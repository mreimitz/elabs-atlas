import { personalFolders } from "./personal-folders.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createOperatorExportServices } from "../../server/managed/operator-export-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { OWNED_CHART_REFUSALS } from "../../server/managed/owned-charts.mjs";
import {
  MCP_PATH,
  flowAdapter,
  mcpAdapter,
} from "../../server/managed/routes/mcp.mjs";
import { runTrashPurge } from "../../server/managed/trash-purge.mjs";
import { CHART_STARTERS } from "../../src/spec/chart-starters.mjs";
import { loadChart } from "../../src/spec/chart-source.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import {
  chartReading,
  savesTableCharts,
} from "../tests/helpers/table-chart-saves.mjs";
import { addRows, createStore } from "../../server/managed/table-rows.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";
import {
  chartCopies,
  figuresChart,
} from "./helpers/published-chart-tables.mjs";
import { templateWorld } from "./template-versions-fixture.mjs";

/**
 * DG-574 on PostgreSQL, through the real composition and over HTTP: charts
 * that belong to a document, story or whiteboard.
 *
 * - The database refuses a chart whose parent is wrong, and a parent and
 *   chart that stop agreeing.
 * - A reader of the document's publications reads the chart revisions
 *   published with them: no newer draft, no chart that was never published,
 *   nothing without access to the document or while it is in the Trash.
 * - An approval publishes the chart revision the document pins together with
 *   the document, or neither. A chart saved in Public publishes the document
 *   again in the same step; while someone else edits the document the save is
 *   refused whole.
 * - A private copy shows the original's published charts. A chart of the copy
 *   becomes a chart of the original when the copy's change is approved, and
 *   later approvals change that one chart.
 * - A document proposed into Public, or published with its Personal folder,
 *   takes the charts it shows along, and no other.
 * - A move, the Trash, a restore, an owner change, the folder's Trash and the
 *   purge take the charts along; on its own a chart refuses all of them.
 * - A document made from a template of Public has its own copies of the
 *   template's charts, made with it or not at all (DG-557).
 * - DG-593: a chart that reads a table stays a draft when it is saved in Public or moved to the
 *   library there, and the answer says so. A save refuses such a chart today
 *   (`rows-not-loaded`), so the services here take it by `savesTableCharts`.
 * - The MCP tool `chart` makes, copies and moves such a chart under the same
 *   rules, and its refusals say what to do.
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
const cursorKeys = `it:${Buffer.alloc(32, 7).toString("base64url")}`;
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
/** A valid chart; `n` tells its saved states apart. */
const chartText = (n) => {
  const text = `${CHART_STARTERS["chart-only"].trimEnd()}\n# State ${n}\n`;
  assert.deepEqual(loadChart(text).diagnostics, []);
  return text;
};
const placed = (id) => `::chart-asset{ref=ws/${id}}`;
const WB_SMALL = await readFile(
  new URL("../tests/fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
/** A whiteboard that places `asset`, or nothing. */
const boardText = (asset = null) =>
  asset === null
    ? WB_SMALL
    : WB_SMALL.replace(
        "\nareas:\n",
        () =>
          `\n  - { id: p-chart, type: placement, asset: ${asset}, resolution: live, box: { x: 0, y: 600, w: 300, h: 200 } }\nareas:\n`,
      );

async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-owned-charts-db-"));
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

test("DG-574 on PostgreSQL: charts that belong to a document", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_owned_charts_${randomUUID().replaceAll("-", "")}`;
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
  await db.query("SET TIME ZONE 'UTC'");
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-owned-charts-"));
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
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
  // Dana owns the folders, Bob and Carol write in them, Alice only reads; Zoe has no
  // access to them. Erin is an administrator.
  const dana = await employee("Dana"),
    bob = await employee("Bob"),
    alice = await employee("Alice"),
    carol = await employee("Carol"),
    zoe = await employee("Zoe"),
    erin = await employee("Erin", [adminGroup]),
    frank = await employee("Frank", [adminGroup]);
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
  const compatibility = {
    contentCompatibility: savesTableCharts(
      createContentCompatibility({ loadEngine }),
    ),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const logged = [];
  let content = null,
    review = null;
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
      createContentServices: (config) => {
        const made = createContentServices({ ...config, ...compatibility });
        if (typeof config.publishPublic === "function") content = made;
        return made;
      },
      createReviewServices: (config) =>
        (review = createReviewServices({
          ...config,
          ...compatibility,
          loadEngine,
        })),
    },
  });
  t.after(() => composed.close());
  const port = await serve(t, {
    ...composed.dependencies,
    mcp: mcpAdapter({
      ...composed.dependencies,
      allowedOrigins: [ORIGIN],
      // As the composition passes it: document_create is offered with it.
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
  /** One request as `who`; a write sends the CSRF token and `ifMatch`. */
  const http = (who, method, path, { ifMatch, body } = {}) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return call(port, path, {
      method,
      headers: {
        Cookie: `__Host-atlas_session=${who.token}`,
        ...(method === "GET"
          ? {}
          : { Origin: ORIGIN, "X-CSRF-Token": who.csrf }),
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
  };
  const get = (who, path) => http(who, "GET", `/api/v1/${path}`);
  const ok = (response, status = 200) => {
    assert.equal(response.status, status, response.body);
    return response.json;
  };

  /** Fixture writes that bypass the database's guards. */
  const fixture = async (sql, values) => {
    await db.query("BEGIN");
    try {
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(sql, values);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  };
  const refusesSql = async (sql, values, message) => {
    await assert.rejects(audited(sql, values), (error) => {
      assert.equal(error.code, "23514", error.message);
      assert.match(error.message, message);
      return true;
    });
  };
  /** A write with its audit row, as the repositories make it. */
  const audited = async (sql, values) => {
    await db.query("BEGIN");
    try {
      await db.query(sql, values);
      await db.query(
        "INSERT INTO audit(id,actor_id,action,resource_id,resource_version,request_id) SELECT gen_random_uuid(),$2,'fixture',id,version,'r' FROM documents WHERE id=$1",
        [values[0], dana.actor.id],
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  };
  const fixtureAudit = (who) => ({
    actorId: who.actor.id,
    action: "fixture",
    requestId: randomUUID(),
  });
  const folder = (title, parentId = null, grants = []) =>
    store.transaction(
      async (tx) => {
        const made = await tx.folders.create({
          name: title,
          parentId,
          ownerIds: [dana.actor.id],
          accessMode: parentId === null ? "restricted" : "inherited",
          audit: fixtureAudit(dana),
        });
        for (const [who, role] of [[dana, "folder-owner"], ...grants])
          await tx.grants.add({
            folderId: made.id,
            tenantId,
            principalType: "user",
            objectId: who.actor.objectId,
            role,
          });
        return made.id;
      },
      { policyMutation: true },
    );
  const row = async (id) =>
    (
      await db.query(
        `SELECT d.id,d.folder_id,d.owner_id,d.visibility,d.kind,d.parent_document_id,
           d.head_revision_id,d.publication_id,d.version::text AS version,
           d.deleted_at IS NOT NULL AS trashed,d.deleted_with_folder_id,
           p.revision_id AS published_revision_id
          FROM documents d LEFT JOIN publications p ON p.id=d.publication_id WHERE d.id=$1`,
        [id],
      )
    ).rows[0];
  const etagOf = async (kind, id) =>
    aggregateEtag({
      tenantId,
      kind,
      id,
      version: (
        await db.query(
          `SELECT version::text AS version FROM ${kind === "folder" ? "folders" : "documents"} WHERE id=$1`,
          [id],
        )
      ).rows[0].version,
    });
  const create = async (who, folderId, title, kind, yaml) =>
    (
      await content.create({
        actor: who.actor,
        input: {
          folderId,
          title,
          kind,
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;
  const save = async (who, id, yaml, base = null) => {
    const current = await row(id),
      reviewBasePublicationId = base ?? current.publication_id;
    await content.save({
      actor: who.actor,
      documentId: id,
      input: {
        expectedRevisionId: current.head_revision_id,
        yaml,
        schemaVersion: "1",
        summary: "Save",
        ...(reviewBasePublicationId ? { reviewBasePublicationId } : {}),
      },
      ifMatch: await etagOf("document", id),
      requestId: randomUUID(),
    });
    return (await row(id)).head_revision_id;
  };
  /** A chart created in `parentId` by `who`, as its creation will write it. */
  const own = async (who, parentId, title, overrides = {}) => {
    const parent = await row(parentId);
    return (
      await store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: parent.folder_id,
          ownerId: parent.owner_id,
          title,
          kind: "chart",
          visibility: parent.visibility,
          parentDocumentId: parentId,
          revision: {
            sourceBytes: Buffer.from(chartText(12)),
            actorId: who.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: fixtureAudit(who),
          ...overrides,
        }),
      )
    ).id;
  };
  const propose = async (who, id, revisionId = null) => {
    const { head_revision_id, publication_id: expected } = await row(id),
      head = revisionId ?? head_revision_id;
    return review.submit({
      actor: who.actor,
      input: {
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: head,
        expectedPublicationId: expected,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
  };
  /** `more`: more of ApproveRequest. */
  const approve = async (proposal, who = dana, more = {}) =>
    review.approve({
      actor: who.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: proposal.expectedPublicationId,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
        ...more,
      },
      ifMatch: (
        await review.proposal({ actor: who.actor, proposalId: proposal.id })
      ).etag,
      idempotencyKey: randomUUID(),
      requestId: randomUUID(),
    });
  /** Publishes `id`'s head: Bob proposes it, Dana approves. */
  async function publish(id) {
    await approve(await propose(bob, id));
    return (await row(id)).publication_id;
  }
  /** The chart revision each chart pin of `revisionId` names. */
  const pinsOf = async (revisionId) =>
    (
      await db.query(
        "SELECT dependency_revision_id AS id FROM revision_dependencies WHERE revision_id=$1 AND kind='chart' ORDER BY reference",
        [revisionId],
      )
    ).rows.map((r) => r.id);
  const revision = async (id) => store.read((tx) => tx.revisions.get(id));
  const edits = async (who, id) =>
    ok(await http(who, "POST", `/api/v1/documents/${id}/lock`));
  const stopsEditing = async (who, id) =>
    ok(await http(who, "DELETE", `/api/v1/documents/${id}/lock`), 204);
  const authors = async (id) =>
    (
      await db.query(
        "SELECT id,actor_id FROM revisions WHERE document_id=$1 ORDER BY created_at,id",
        [id],
      )
    ).rows;
  const auditOf = async (id, action) =>
    (
      await db.query(
        "SELECT actor_id,details FROM audit WHERE resource_id=$1 AND action=$2 ORDER BY created_at,id",
        [id, action],
      )
    ).rows;
  const move = async (who, kind, id, destinationFolderId) => {
    const path = `/api/v1/${kind}s/${id}/move`;
    const preview = await http(who, "POST", `${path}-preview`, {
      body: { destinationFolderId },
    });
    if (preview.status !== 201 && preview.status !== 200) return preview;
    return http(who, "POST", path, {
      ifMatch: preview.json.sourceEtag,
      body: {
        previewId: preview.json.id,
        destinationFolderId,
        expectedDestinationEtag: preview.json.destinationEtag,
        acknowledgeExposure: preview.json.broadensAccess,
      },
    });
  };
  const trash = async (who, kind, id) =>
    http(who, "DELETE", `/api/v1/${kind}s/${id}`, {
      ifMatch: await etagOf(kind, id),
    });
  const restore = async (who, kind, id) =>
    http(who, "POST", `/api/v1/${kind}s/${id}/restore-deleted`, {
      ifMatch: await etagOf(kind, id),
      body: {},
    });
  const setOwner = async (who, id, to) =>
    http(who, "PUT", `/api/v1/documents/${id}/owner`, {
      ifMatch: await etagOf("document", id),
      body: {
        owner: { type: "user", tenantId, objectId: to.actor.objectId },
      },
    });
  const ownedOnly = (response) => {
    assert.equal(response.status, 409, response.body);
    assert.match(
      response.json.error,
      /^This chart belongs to .+\. Move it to the library first[.,]/,
    );
  };

  const members = [
    [bob, "contributor"],
    [carol, "contributor"],
    [alice, "reader"],
  ];
  const team = await folder("Team", null, members),
    plans = await folder("Plans", team);

  await t.test(
    "the database keeps a chart with its parent, whoever writes",
    async () => {
      const parent = await create(bob, team, "Guarded", "doc", "# Guarded\n");
      const diagram = await create(
        bob,
        team,
        "Not a parent",
        "diagram",
        'diagram: "1"\ntitle: Not a parent\nkind: architecture\nnodes:\n  - id: a\n',
      );
      const library = await create(
        bob,
        team,
        "Library chart",
        "chart",
        chartText(12),
      );
      const chart = await own(bob, parent, "Guarded chart");
      assert.equal((await row(chart)).parent_document_id, parent);
      assert.equal((await row(library)).parent_document_id, null);

      const refused = (promise, message) =>
        assert.rejects(promise, (error) => {
          assert.equal(error.code, "invalid-input", error.message);
          assert.match(error.cause.message, message);
          return true;
        });
      const apart = /differs from its parent/;
      await refused(own(bob, diagram, "In a diagram"), /parent invalid/);
      await refused(own(bob, chart, "In a chart"), /parent invalid/);
      await refused(
        own(bob, parent, "A document", { kind: "doc" }),
        /document_parent_shape/,
      );
      await refused(own(bob, parent, "Elsewhere", { folderId: plans }), apart);
      await refused(
        own(bob, parent, "Private", { visibility: "private" }),
        apart,
      );
      await refused(
        own(bob, parent, "Dana's", { ownerId: dana.actor.id }),
        apart,
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT id FROM documents WHERE parent_document_id=$1",
            [parent],
          )
        ).rows.map((r) => r.id),
        [chart],
      );

      const set =
        "UPDATE documents SET parent_document_id=$2,version=version+1 WHERE id=$1";
      await refusesSql(set, [library, parent], /set at creation/);
      const other = await create(bob, team, "Other", "doc", "# Other\n");
      await refusesSql(set, [chart, other], /set at creation/);
      for (const id of [parent, chart])
        for (const change of [
          ["folder_id", plans],
          ["owner_id", dana.actor.id],
          ["deleted_at", new Date()],
        ])
          await refusesSql(
            `UPDATE documents SET ${change[0]}=$2,version=version+1 WHERE id=$1`,
            [id, change[1]],
            apart,
          );
      // Out to the library, and then on its own.
      await audited(set, [chart, null]);
      await refusesSql(set, [chart, parent], /set at creation/);
      ok(await move(dana, "document", chart, plans));
      assert.equal((await row(chart)).folder_id, plans);
      assert.equal((await row(parent)).folder_id, team);
    },
  );

  // A document published twice with its chart, which has changed since.
  const report = await create(bob, team, "Report", "doc", "# Report\n");
  const revenue = await own(bob, report, "Revenue");
  const first = (await row(revenue)).head_revision_id;
  await save(bob, report, `# Report\n\n${placed(revenue)}\n`);
  const reportOld = await publish(report);
  const revenueOld = (await row(revenue)).publication_id;
  assert.equal((await row(revenue)).published_revision_id, first);
  const second = await save(bob, revenue, chartText(15));
  await save(bob, report, `# Report\n\nAgain.\n\n${placed(revenue)}\n`);
  const reportNew = await publish(report);
  const revenueNew = (await row(revenue)).publication_id;
  const draft = await save(bob, revenue, chartText(99));
  assert.equal((await row(revenue)).published_revision_id, second);
  assert.notEqual(revenueOld, revenueNew);
  // Put in the document, taken out again, never published with it.
  const removed = await own(bob, report, "Removed");
  const removedRevision = (await row(removed)).head_revision_id;

  const reads = (id, revisionId) => [
    `documents/${id}/revisions/${revisionId}`,
    `documents/${id}/revisions/${revisionId}/snapshot`,
    `documents/${id}/revisions/${revisionId}/references`,
  ];
  const refuses = async (who, path) => {
    const response = await get(who, path);
    assert.ok(
      [403, 404].includes(response.status),
      `${path}: ${response.status} ${response.body}`,
    );
    assert.doesNotMatch(response.body, /# State/, path);
  };

  await t.test(
    "a reader reads the chart revisions published with the document, the older one included, and no other",
    async () => {
      // The condition: the document's own older publication opens as well.
      for (const id of [reportOld, reportNew]) {
        ok(await get(alice, `publications/${id}`));
        ok(await get(alice, `publications/${id}/snapshot`));
      }
      for (const [id, value] of [
        [revenueOld, 12],
        [revenueNew, 15],
      ]) {
        ok(await get(alice, `publications/${id}`));
        const snapshot = await get(alice, `publications/${id}/snapshot`);
        ok(snapshot);
        assert.match(snapshot.body, new RegExp(`# State ${value}\\b`));
      }
      const current = await get(alice, `documents/${revenue}/published`);
      ok(current);
      assert.match(current.body, /# State 15\b/);
      assert.doesNotMatch(current.body, /# State 99/);
      // By revision the chart answers as the document itself does.
      const own = await get(
        alice,
        `documents/${report}/revisions/${(await row(report)).published_revision_id}`,
      );
      for (const revisionId of [first, second])
        assert.equal(
          (await get(alice, `documents/${revenue}/revisions/${revisionId}`))
            .status,
          own.status,
        );
    },
  );

  await t.test(
    "a reader never gets the chart's newer draft, nor its history",
    async () => {
      for (const path of reads(revenue, draft)) await refuses(alice, path);
      await refuses(
        alice,
        `documents/${revenue}/compare?baseRevisionId=${second}&targetRevisionId=${draft}`,
      );
      for (const path of [
        `documents/${revenue}`,
        `documents/${revenue}/revisions`,
        `documents/${revenue}/history`,
      ]) {
        const response = await get(alice, path);
        assert.ok(
          !response.body.includes(draft) && !/# State 99/.test(response.body),
          `${path}: ${response.body}`,
        );
      }
      // Whoever writes the document reads it.
      ok(await get(bob, `documents/${revenue}/revisions/${draft}`));
      ok(await get(dana, `documents/${revenue}/revisions/${draft}`));
    },
  );

  await t.test(
    "a chart removed from the document before its first publication is never read by a reader",
    async () => {
      for (const path of [
        `documents/${removed}`,
        `documents/${removed}/published`,
        `documents/${removed}/publications`,
        ...reads(removed, removedRevision),
      ]) {
        const response = await get(alice, path);
        if (path.endsWith("/publications") && response.status === 200)
          assert.deepEqual(response.json.items, []);
        else await refuses(alice, path);
      }
      ok(await get(bob, `documents/${removed}/revisions/${removedRevision}`));
    },
  );

  await t.test(
    "nobody without access to the document reads its charts; a grant on the chart gives nothing",
    async () => {
      await fixture(
        "INSERT INTO asset_grants(id,document_id,tenant_id,principal_type,object_id,role) VALUES(gen_random_uuid(),$1,$2,'user',$3,'reader')",
        [revenue, tenantId, zoe.actor.objectId],
      );
      for (const path of [
        `publications/${revenueOld}`,
        `publications/${revenueNew}`,
        `publications/${revenueNew}/snapshot`,
        `documents/${revenue}`,
        `documents/${revenue}/published`,
        ...reads(revenue, second),
        ...reads(revenue, draft),
      ])
        await refuses(zoe, path);
      await fixture("DELETE FROM asset_grants WHERE document_id=$1", [revenue]);
    },
  );

  await t.test(
    "another document that shows the chart opens it for nobody without access to its own document",
    async () => {
      const source = await create(bob, team, "Source", "doc", "# Source\n");
      const chart = await own(bob, source, "Source chart");
      await save(bob, source, `# Source\n\n${placed(chart)}\n`);
      await publish(source);
      const published = await row(chart);
      assert.notEqual(published.publication_id, null);

      const open = await folder("Open", null, [
        [bob, "contributor"],
        [zoe, "reader"],
      ]);
      const shows = await create(
        bob,
        open,
        "Shows it",
        "doc",
        `# Shows it\n\n${placed(chart)}\n`,
      );
      const shown = await publish(shows);
      assert.deepEqual(await pinsOf((await row(shows)).published_revision_id), [
        published.published_revision_id,
      ]);

      ok(await get(zoe, `publications/${shown}`));
      for (const path of [
        `publications/${shown}/snapshot`,
        `publications/${shown}/references`,
        `documents/${shows}/published`,
      ])
        assert.doesNotMatch((await get(zoe, path)).body, /# State/, path);
      for (const path of [
        `publications/${published.publication_id}`,
        `publications/${published.publication_id}/snapshot`,
        `publications/${published.publication_id}/references`,
        `documents/${chart}`,
        `documents/${chart}/published`,
        ...reads(chart, published.published_revision_id),
      ])
        await refuses(zoe, path);
    },
  );

  await t.test(
    "proposing without the right to write adds no revision to the document",
    async () => {
      const place = await folder("Handed over", null, [[bob, "contributor"]]);
      const brief = await create(dana, place, "Brief", "doc", "# Brief\n");
      const chart = await own(bob, brief, "Brief chart");
      const sent = await save(bob, brief, `# Brief\n\n${placed(chart)}\n`);
      const pinned = await pinsOf(sent);
      // The chart moved on, so a writer's proposal would take its new state.
      assert.notDeepEqual([await save(dana, chart, chartText(31))], pinned);
      // Bob still reads the drafts, through a grant on the document, and
      // writes nothing any more.
      await fixture(
        "UPDATE folder_grants SET role='reader' WHERE folder_id=$1 AND object_id=$2",
        [place, bob.actor.objectId],
      );
      await fixture(
        "INSERT INTO asset_grants(id,document_id,tenant_id,principal_type,object_id,role) VALUES(gen_random_uuid(),$1,$2,'user',$3,'reader')",
        [brief, tenantId, bob.actor.objectId],
      );
      const before = await authors(brief);
      const proposal = await propose(bob, brief);
      assert.equal(proposal.submittedRevisionId, sent);
      assert.equal((await row(brief)).head_revision_id, sent);
      assert.deepEqual(await authors(brief), before);
      assert.deepEqual(await pinsOf(sent), pinned);
    },
  );

  await t.test(
    "an approval publishes the chart as it was proposed, with the document; a later save waits",
    async () => {
      // Carol's document, so that she is neither the author nor the approver.
      const plan = await create(carol, team, "Plan", "doc", "# Plan\n");
      const chart = await own(bob, plan, "Plan chart");
      await save(bob, plan, `# Plan\n\n${placed(chart)}\n`);
      const other = await create(
        carol,
        team,
        "Other plan",
        "doc",
        `# Other\n\n${placed(chart)}\n`,
      );
      const proposedChart = await save(bob, chart, chartText(21));
      const before = (await row(plan)).head_revision_id;
      const proposal = await propose(bob, plan);
      // The proposal takes the chart's last saved state; the text is the same.
      assert.notEqual(proposal.submittedRevisionId, before);
      assert.equal(
        (await row(plan)).head_revision_id,
        proposal.submittedRevisionId,
      );
      const [was, is] = [
        await revision(before),
        await revision(proposal.submittedRevisionId),
      ];
      assert.ok(
        Buffer.from(is.sourceBytes).equals(Buffer.from(was.sourceBytes)),
      );
      assert.equal(is.actorId, bob.actor.id);
      assert.deepEqual(await pinsOf(is.id), [proposedChart]);
      // The revision first sent is in that open proposal too.
      await assert.rejects(
        propose(bob, plan, before),
        (e) => e.code === "conflict" && e.rule === "revision-already-proposed",
      );

      const later = await save(bob, chart, chartText(22));
      const wrote = await authors(chart);
      await approve(proposal);
      const published = await row(chart);
      assert.equal(published.published_revision_id, proposedChart);
      assert.equal(published.head_revision_id, later);
      assert.deepEqual(await authors(chart), wrote);
      assert.deepEqual(await pinsOf((await row(plan)).published_revision_id), [
        proposedChart,
      ]);
      const read = await get(alice, `documents/${chart}/published`);
      ok(read);
      assert.match(read.body, /# State 21\b/);
      await refuses(alice, `documents/${chart}/revisions/${later}`);
      // Carol is told about her other document, not about the one published.
      assert.deepEqual(
        (
          await db.query(
            "SELECT document_id,event FROM notification_entries WHERE part_document_id=$1 AND recipient_id=$2",
            [chart, carol.actor.id],
          )
        ).rows,
        [{ document_id: other, event: "part-republished" }],
      );
    },
  );

  await t.test(
    "a chart is never published alone, and not when its document is not",
    async () => {
      const memo = await create(bob, team, "Memo", "doc", "# Memo\n");
      const chart = await own(bob, memo, "Memo chart");
      const head = (await row(chart)).head_revision_id;
      ownedOnly(
        await http(bob, "POST", "/api/v1/proposals", {
          body: {
            targetDocumentId: chart,
            submittedDocumentId: chart,
            submittedRevisionId: head,
            expectedPublicationId: null,
            summary: "Alone.",
          },
        }),
      );
      await save(bob, memo, `# Memo\n\n${placed(chart)}\n`);
      const proposal = await propose(bob, memo);
      await edits(carol, memo);
      await assert.rejects(approve(proposal), (e) => e.code === "locked");
      for (const id of [memo, chart])
        assert.equal((await row(id)).publication_id, null);
      await stopsEditing(carol, memo);
      await approve(proposal);
      assert.equal((await row(chart)).published_revision_id, head);
      assert.notEqual((await row(memo)).publication_id, null);
    },
  );

  /** A private copy of document `id` as it is published, made by `who`. */
  const copyOf = async (who, id) =>
    ok(
      await http(who, "POST", "/api/v1/copies", {
        body: { sourcePublicationId: (await row(id)).publication_id },
      }),
      201,
    ).documentId;
  /** `who` proposes the head of their copy `copy` into its original `id`. */
  const proposeCopy = async (who, copy, id) => {
    const head = await revision((await row(copy)).head_revision_id);
    return review.submit({
      actor: who.actor,
      input: {
        targetDocumentId: id,
        submittedDocumentId: copy,
        submittedRevisionId: head.id,
        expectedPublicationId: head.reviewBasePublicationId,
        summary: "From my copy.",
      },
      requestId: randomUUID(),
    });
  };
  const linkOf = async (id) =>
    (await db.query("SELECT published_as FROM documents WHERE id=$1", [id]))
      .rows[0].published_as;
  const chartsOf = async (id) =>
    (
      await db.query(
        "SELECT id FROM documents WHERE parent_document_id=$1 ORDER BY created_at,id",
        [id],
      )
    ).rows.map((r) => r.id);
  const textOf = async (revisionId) =>
    Buffer.from((await revision(revisionId)).sourceBytes).toString("utf8");
  const publishedText = async (id) =>
    textOf((await row(id)).published_revision_id);
  /** `text` without the heading IDs that every save adds. */
  const plain = (text) => text.replace(/ \{#s-[a-z0-9]+\}/g, "");
  /**
   * `who` saves their copy `copy` on top of what its original `id` publishes
   * now, as the app's update from the original does.
   */
  const saveCopy = async (who, copy, id, yaml) =>
    save(who, copy, yaml, (await row(id)).publication_id);

  await t.test(
    "a chart changed in a private copy becomes one chart of the original, and later approvals change that one",
    async () => {
      const guide = await create(bob, team, "Guide", "doc", "# Guide\n");
      const first = await own(bob, guide, "Guide chart");
      await save(bob, guide, `# Guide\n\n${placed(first)}\n`);
      await publish(guide);
      const firstBefore = await row(first);

      // The copy shows the original's chart; it makes none of its own.
      const copy = await copyOf(carol, guide);
      assert.deepEqual(await chartsOf(copy), []);
      assert.deepEqual(await pinsOf((await row(copy)).head_revision_id), [
        firstBefore.published_revision_id,
      ]);

      // Carol's own chart replaces it in the copy.
      const mine = await own(carol, copy, "Guide chart, changed");
      const proposedChart = await save(carol, mine, chartText(61));
      await save(carol, copy, `# Guide\n\n${placed(mine)}\n`);
      const proposal = await proposeCopy(carol, copy, guide);
      await save(carol, mine, chartText(62));
      // Bob goes on with the original meanwhile.
      const draft = await save(
        bob,
        guide,
        `# Guide\n\nBob.\n\n${placed(first)}\n`,
      );
      await approve(proposal);

      const added = await linkOf(mine);
      assert.deepEqual(await chartsOf(guide), [first, added]);
      assert.deepEqual(await chartsOf(copy), [mine]);
      const made = await row(added),
        original = await row(guide);
      assert.equal(made.visibility, "shared");
      assert.equal(made.folder_id, original.folder_id);
      assert.equal(made.owner_id, original.owner_id);
      assert.equal(await publishedText(added), await textOf(proposedChart));
      assert.deepEqual(
        (await authors(added)).map((r) => r.actor_id),
        [carol.actor.id],
      );
      assert.equal(
        plain(await publishedText(guide)),
        `# Guide\n\n${placed(added)}\n`,
      );
      assert.deepEqual(await pinsOf(original.published_revision_id), [
        made.published_revision_id,
      ]);
      assert.deepEqual(await row(first), firstBefore);
      const read = await get(alice, `documents/${added}/published`);
      ok(read);
      assert.match(read.body, /# State 61\b/);
      await refuses(alice, `documents/${mine}/revisions/${proposedChart}`);

      // Bob's draft is still the latest state of the original, and his.
      assert.notEqual(original.head_revision_id, draft);
      assert.equal(
        await textOf(original.head_revision_id),
        await textOf(draft),
      );
      assert.equal(
        (await revision(original.head_revision_id)).actorId,
        bob.actor.id,
      );

      // A second approval from the same copy changes the same chart.
      await saveCopy(
        carol,
        copy,
        guide,
        `# Guide\n\nAgain.\n\n${placed(mine)}\n`,
      );
      await approve(await proposeCopy(carol, copy, guide));
      assert.equal(await linkOf(mine), added);
      assert.deepEqual(await chartsOf(guide), [first, added]);
      assert.match(await publishedText(added), /# State 62\b/);

      // Carol proposes a change of the text only; then Bob changes that chart.
      await saveCopy(
        carol,
        copy,
        guide,
        `# Guide\n\nText.\n\n${placed(mine)}\n`,
      );
      const stale = await proposeCopy(carol, copy, guide);
      await save(bob, added, chartText(63));
      await save(bob, guide, `# Guide\n\nAgain.\n\n${placed(added)}\n`);
      await publish(guide);
      assert.match(await publishedText(added), /# State 63\b/);
      await assert.rejects(approve(stale), (e) => e.code === "conflict");
      const reconciled = await http(
        carol,
        "POST",
        `/api/v1/proposals/${stale.id}/reconcile`,
        {
          ifMatch: (
            await review.proposal({
              actor: carol.actor,
              proposalId: stale.id,
            })
          ).etag,
          body: { expectedRevisionId: (await row(copy)).head_revision_id },
        },
      );
      assert.equal(ok(reconciled).outcome, "reconciled");
      assert.equal(
        plain(await textOf((await row(copy)).head_revision_id)),
        `# Guide\n\nText.\n\n${placed(mine)}\n`,
      );
      await approve(await proposeCopy(carol, copy, guide));
      assert.equal(
        plain(await publishedText(guide)),
        `# Guide\n\nText.\n\n${placed(added)}\n`,
      );
      assert.match(await publishedText(added), /# State 63\b/);
    },
  );

  await t.test(
    "a copy brings back the original's chart and two of its own together",
    async () => {
      const report = await create(bob, team, "Report", "doc", "# Report\n");
      const first = await own(bob, report, "Report chart");
      await save(bob, report, `# Report\n\n${placed(first)}\n`);
      await publish(report);
      const copy = await copyOf(carol, report);
      const two = [
        await own(carol, copy, "One"),
        await own(carol, copy, "Two"),
      ];
      await save(carol, two[1], chartText(65));
      const text = (ids) => `# Report\n\n${ids.map(placed).join("\n\n")}\n`;
      await save(carol, copy, text([first, ...two]));
      await approve(await proposeCopy(carol, copy, report));
      const added = [await linkOf(two[0]), await linkOf(two[1])];
      assert.notEqual(added[0], added[1]);
      assert.equal(plain(await publishedText(report)), text([first, ...added]));
      assert.match(await publishedText(added[0]), /# State 12\b/);
      assert.match(await publishedText(added[1]), /# State 65\b/);
    },
  );

  await t.test(
    "a chart of a copied whiteboard becomes a chart of the original board, as it was when proposed",
    async () => {
      const board = await create(
        bob,
        team,
        "Team board",
        "whiteboard",
        boardText(),
      );
      await publish(board);
      const copy = await copyOf(carol, board);
      const mine = await own(carol, copy, "Board chart");
      await save(carol, copy, boardText(mine));
      const proposal = await proposeCopy(carol, copy, board);
      await save(carol, mine, chartText(71));
      await approve(proposal);
      const added = await linkOf(mine);
      assert.deepEqual(await chartsOf(board), [added]);
      assert.equal(await publishedText(board), boardText(added));
      assert.match(await publishedText(added), /# State 12\b/);
      await saveCopy(carol, copy, board, `${boardText(mine)}# Again\n`);
      await approve(await proposeCopy(carol, copy, board));
      assert.deepEqual(await chartsOf(board), [added]);
      assert.match(await publishedText(added), /# State 71\b/);
    },
  );

  // DG-557: an approval publishes what the board shows, or nothing. The chart of a private copy
  // is the only kind that is stored with errors; Dana, who approves, may not read it.
  /** A copy of a new published board, by Carol, with a chart of its own that has errors. */
  const brokenCopy = async (title, shows) => {
    const board = await create(bob, team, title, "whiteboard", boardText());
    await publish(board);
    const copy = await copyOf(carol, board);
    const mine = await own(carol, copy, "Broken secret");
    await save(carol, copy, boardText(mine));
    await save(carol, copy, `${boardText(shows ? mine : null)}# Changed\n`);
    await store.transaction(async (tx) => {
      const d = await tx.documents.get(mine);
      await tx.documents.append({
        documentId: mine,
        expectedHeadRevisionId: d.headRevisionId,
        expectedVersion: d.version,
        revision: {
          sourceBytes: Buffer.from("chart: nonsense\n"),
          actorId: carol.actor.id,
          valid: false,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: fixtureAudit(carol),
      });
    });
    return { board, mine, proposal: await proposeCopy(carol, copy, board) };
  };

  await t.test(
    "DG-557: a board that shows a broken chart of its own is not approved, and its name stays with who may read it",
    async () => {
      const { board, mine, proposal } = await brokenCopy("Broken board", true);
      const before = await row(board);
      await assert.rejects(approve(proposal), (error) => {
        assert.equal(error.code, "owned-chart-refused", error.stack);
        assert.equal(error.refusal, "board-chart");
        assert.equal(error.title, undefined);
        assert.equal(error.reason, undefined);
        return true;
      });
      assert.deepEqual(await row(board), before);
      assert.deepEqual(await chartsOf(board), []);
      assert.equal(await linkOf(mine), null);
      assert.equal(
        (
          await review.proposal({
            actor: dana.actor,
            proposalId: proposal.id,
          })
        ).value.status,
        "submitted",
      );
    },
  );

  await t.test(
    "DG-557: a broken chart the board no longer shows does not stop its approval",
    async () => {
      const { board, mine, proposal } = await brokenCopy("Mended board", false);
      await approve(proposal);
      assert.equal(await publishedText(board), `${boardText()}# Changed\n`);
      assert.deepEqual(await chartsOf(board), []);
      assert.equal(await linkOf(mine), null);
    },
  );

  await t.test(
    "the database takes the link of a copy's chart only to a published chart of the original",
    async () => {
      const source = await create(bob, team, "Source", "doc", "# Source\n");
      await publish(source);
      const copy = await copyOf(carol, source);
      const mine = await own(carol, copy, "Mine"),
        unpublished = await own(bob, source, "Unpublished");
      const other = await create(bob, team, "Other", "doc", "# Other\n");
      const foreign = await own(bob, other, "Foreign");
      await save(bob, other, `# Other\n\n${placed(foreign)}\n`);
      await publish(other);
      for (const to of [unpublished, foreign])
        await assert.rejects(
          audited(
            "UPDATE documents SET published_as=$2,version=version+1 WHERE id=$1",
            [mine, to],
          ),
          (error) => error.code === "23514",
        );
      assert.equal(await linkOf(mine), null);
    },
  );

  // Public: Erin and Frank own it; a contributor grant there gives Bob nothing.
  const folders = createFolderServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
    directory,
  });
  const publicArea = await folders.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const assets = publicArea.children["public-assets"].id;
  await store.transaction(
    (tx) =>
      tx.grants.add({
        folderId: assets,
        tenantId,
        principalType: "user",
        objectId: bob.actor.objectId,
        role: "contributor",
      }),
    { policyMutation: true },
  );
  /** A chart's save as the editor sends it. */
  const saveHttp = async (who, id, yaml) => {
    const current = await row(id);
    return http(who, "POST", `/api/v1/documents/${id}/revisions`, {
      ifMatch: await etagOf("document", id),
      body: {
        expectedRevisionId: current.head_revision_id,
        yaml,
        schemaVersion: "1",
        summary: "Save",
        reviewBasePublicationId: current.publication_id,
      },
    });
  };
  const isPublished = async (id) => {
    const now = await row(id);
    assert.notEqual(now.publication_id, null);
    assert.equal(now.published_revision_id, now.head_revision_id);
    return now;
  };
  const refusedPublications = (id) =>
    logged.filter(
      (e) => e.event === "public-auto-publish-failed" && e.documentId === id,
    ).length;
  const handbook = await create(
    erin,
    assets,
    "Handbook",
    "doc",
    "# Handbook\n",
  );
  const trend = await own(erin, handbook, "Trend");

  await t.test(
    "a chart saved in Public is published with its document, in one step",
    async () => {
      assert.equal((await row(trend)).publication_id, null);
      await save(erin, handbook, `# Handbook\n\n${placed(trend)}\n`);
      const chartBefore = await isPublished(trend),
        before = await isPublished(handbook);
      const saved = await saveHttp(erin, trend, chartText(31));
      ok(saved, 201);
      assert.equal(saved.headers.etag, await etagOf("document", trend));
      const chart = await isPublished(trend),
        after = await isPublished(handbook);
      assert.equal(chart.head_revision_id, saved.json.id);
      assert.notEqual(chart.publication_id, chartBefore.publication_id);
      assert.notEqual(after.publication_id, before.publication_id);
      assert.deepEqual(await pinsOf(after.head_revision_id), [saved.json.id]);
      const [was, is] = [
        await revision(before.head_revision_id),
        await revision(after.head_revision_id),
      ];
      assert.ok(
        Buffer.from(is.sourceBytes).equals(Buffer.from(was.sourceBytes)),
      );
      const read = await get(zoe, `documents/${trend}/published`);
      ok(read);
      assert.match(read.body, /# State 31\b/);
      assert.equal(refusedPublications(trend), 0);
    },
  );

  await t.test(
    "DG-561: a chart with a blocking check saved in Public stays a draft; its published version stands",
    async () => {
      const before = [await row(trend), await row(handbook)];
      // A pie of a negative value: the pie-negative check blocks its publication.
      const pie = JSON.stringify({
        chart: 1,
        title: "Trend",
        form: "pie",
        data: {
          columns: [
            { key: "k", label: "Name", type: "text" },
            { key: "v", label: "Value", type: "number" },
          ],
          rows: [
            ["Alpha", 3],
            ["Beta", -5],
          ],
        },
        encoding: { x: "k", y: "v" },
        text: {
          headline: { text: "Beta leads" },
          source: { text: "Source: sample data." },
        },
        parts: [{ id: "chart", kind: "chart", width: "full" }],
      });
      assert.deepEqual(loadChart(pie).diagnostics, []);
      const saved = await saveHttp(erin, trend, pie);
      ok(saved, 201);
      const [chart, parent] = [await row(trend), await row(handbook)];
      assert.equal(chart.head_revision_id, saved.json.id);
      assert.equal(chart.publication_id, before[0].publication_id);
      assert.equal(chart.published_revision_id, before[0].head_revision_id);
      assert.equal(parent.publication_id, before[1].publication_id);
      assert.equal(refusedPublications(trend), 1);
      const read = await get(zoe, `documents/${trend}/published`);
      ok(read);
      assert.match(read.body, /# State 31\b/);
    },
  );

  await t.test(
    "while someone else edits the document, the chart's save in Public is refused whole",
    async () => {
      const before = [await row(trend), await row(handbook)];
      await edits(frank, handbook);
      const refused = await saveHttp(erin, trend, chartText(32));
      assert.equal(refused.status, 409, refused.body);
      assert.equal(refused.json.code, "locked");
      assert.match(refused.json.error, /^Frank is editing/);
      assert.deepEqual([await row(trend), await row(handbook)], before);
      await stopsEditing(frank, handbook);
      ok(await saveHttp(erin, trend, chartText(32)), 201);
      await isPublished(trend);
      await isPublished(handbook);
    },
  );

  await t.test(
    "a chart whose document cannot be published again stays a draft, and readers keep the published one",
    async () => {
      const before = [await row(trend), await row(handbook)];
      const refused = refusedPublications(trend);
      const bobs = await saveHttp(bob, trend, chartText(33));
      assert.ok([403, 404].includes(bobs.status), bobs.body);
      assert.deepEqual([await row(trend), await row(handbook)], before);
      // The database refuses the document's publication, which comes after
      // the chart's: both are undone, and the save stands.
      await db.query(
        `CREATE FUNCTION refuse_handbook() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN RAISE EXCEPTION 'refused' USING ERRCODE='23514'; END $$`,
      );
      await db.query(
        `CREATE TRIGGER refuse_handbook BEFORE INSERT ON publications FOR EACH ROW
         WHEN (NEW.document_id='${handbook}') EXECUTE FUNCTION refuse_handbook()`,
      );
      try {
        ok(await saveHttp(erin, trend, chartText(33)), 201);
      } finally {
        await db.query("DROP TRIGGER refuse_handbook ON publications");
        await db.query("DROP FUNCTION refuse_handbook()");
      }
      const chart = await row(trend);
      assert.equal(chart.publication_id, before[0].publication_id);
      assert.notEqual(chart.head_revision_id, before[0].head_revision_id);
      assert.deepEqual(await row(handbook), before[1]);
      assert.equal(refusedPublications(trend), refused + 1);
      const read = await get(zoe, `documents/${trend}/published`);
      ok(read);
      assert.match(read.body, /# State 32\b/);
      await refuses(
        zoe,
        `documents/${trend}/revisions/${chart.head_revision_id}`,
      );
    },
  );

  await t.test(
    "with a draft of the document waiting, the chart waits too and is published with it",
    async () => {
      // A draft from before saves in Public were published.
      const published = await row(handbook);
      await createContentServices({
        store,
        tenantId,
        clock: Date.now,
        administratorEvidence,
        ...compatibility,
      }).save({
        actor: erin.actor,
        documentId: handbook,
        input: {
          expectedRevisionId: published.head_revision_id,
          yaml: `# Handbook\n\nDraft.\n\n${placed(trend)}\n`,
          schemaVersion: "1",
          summary: "Save",
          reviewBasePublicationId: published.publication_id,
        },
        ifMatch: await etagOf("document", handbook),
        requestId: randomUUID(),
      });
      const before = [await row(trend), await row(handbook)];
      assert.notEqual(
        before[1].head_revision_id,
        before[1].published_revision_id,
      );
      ok(await saveHttp(erin, trend, chartText(34)), 201);
      assert.equal((await row(trend)).publication_id, before[0].publication_id);
      assert.deepEqual(await row(handbook), before[1]);
      await save(erin, handbook, `# Handbook\n\nBoth.\n\n${placed(trend)}\n`);
      const chart = await isPublished(trend),
        after = await isPublished(handbook);
      assert.deepEqual(await pinsOf(after.head_revision_id), [
        chart.head_revision_id,
      ]);
      const read = await get(zoe, `documents/${trend}/published`);
      ok(read);
      assert.match(read.body, /# State 34\b/);
    },
  );

  await t.test(
    "a whiteboard publishes the charts of its own it places, and not the others",
    async () => {
      const board = await create(
        erin,
        assets,
        "Board",
        "whiteboard",
        boardText(),
      );
      const shown = await own(erin, board, "Shown"),
        spare = await own(erin, board, "Spare");
      await save(erin, board, boardText(shown));
      await isPublished(shown);
      const before = await isPublished(board);
      ok(await saveHttp(erin, shown, chartText(41)), 201);
      await isPublished(shown);
      assert.deepEqual(await row(board), before);
      ok(await saveHttp(erin, spare, chartText(42)), 201);
      assert.equal((await row(spare)).publication_id, null);
    },
  );

  // Carol's own documents, on their way to Public.
  const carolHome = (
    await personalFolders(folders, {
      actor: carol.actor,
      requestId: randomUUID(),
    })
  ).children["personal-documents"].id;
  const carolFolder = async (title) =>
    (
      await folders.create({
        actor: carol.actor,
        input: {
          parentId: carolHome,
          name: title,
          accessMode: "inherited",
          grants: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;
  /** Carol proposes `id` into Public › Assets and Erin approves: the copy. */
  async function intoPublic(id, between = async () => {}) {
    const proposal = await review.submit({
      actor: carol.actor,
      input: {
        targetFolderId: assets,
        submittedDocumentId: id,
        submittedRevisionId: (await row(id)).head_revision_id,
        expectedPublicationId: null,
        summary: "Share it.",
      },
      requestId: randomUUID(),
    });
    await between();
    await approve(proposal, erin);
    return linkOf(id);
  }
  /** `copy` is a published chart of `parent` that shows state `n` to everyone. */
  async function publicChart(copy, parent, n) {
    assert.notEqual(copy, null);
    const chart = await row(copy),
      owner = await row(parent);
    assert.equal(chart.parent_document_id, parent);
    for (const field of ["folder_id", "owner_id", "visibility"])
      assert.equal(chart[field], owner[field], field);
    const read = await get(zoe, `documents/${copy}/published`);
    ok(read);
    assert.match(read.body, new RegExp(`# State ${n}\\b`));
    return chart;
  }

  for (const kind of ["doc", "whiteboard"])
    await t.test(
      `a ${kind} approved into a Public folder takes the charts it shows along, as proposed`,
      async () => {
        const board = kind === "whiteboard",
          text = (id) =>
            board ? boardText(id) : `# Into Public\n\n${placed(id)}\n`;
        const source = await create(
          carol,
          carolHome,
          `Into Public, ${kind}`,
          kind,
          board ? boardText() : "# Into Public\n",
        );
        const shown = await own(carol, source, "Shown"),
          spare = await own(carol, source, "Spare");
        await save(carol, shown, chartText(71));
        await save(carol, source, text(shown));
        const copy = await intoPublic(source, () =>
          save(carol, shown, chartText(72)),
        );
        const shownCopy = await linkOf(shown);
        assert.deepEqual(await chartsOf(copy), [shownCopy]);
        assert.equal(await linkOf(spare), null);
        const chart = await publicChart(shownCopy, copy, 71);
        const published = await publishedText(copy);
        assert.ok(published.includes(shownCopy), published);
        assert.ok(!published.includes(shown), published);
        if (!board)
          assert.deepEqual(
            await pinsOf((await row(copy)).published_revision_id),
            [chart.published_revision_id],
          );
        await refuses(
          zoe,
          `documents/${shown}/revisions/${(await row(shown)).head_revision_id}`,
        );
      },
    );

  // DG-557: whoever reviews a proposal reads the charts its approval publishes. One case for each
  // way a chart is published; each sends back what it was shown, as the app does.
  const shownCharts = async (who, proposal) =>
    ok(await get(who, `proposals/${proposal.id}/charts`));
  /** Approves as `who`, who was shown `shown`. */
  const approveShown = (proposal, who, shown) => {
    assert.match(shown.publishedChartsDigest, /^[a-f0-9]{64}$/);
    return approve(proposal, who, {
      publishedChartsDigest: shown.publishedChartsDigest,
    });
  };
  /** The one chart of an answer: its state and text, and that the text is of that revision. */
  const onlyChart = async (shown, state, n) => {
    assert.equal(shown.total, 1);
    assert.equal(shown.next, null);
    const [chart] = shown.charts;
    assert.equal(chart.state, state, JSON.stringify(chart));
    assert.match(chart.yaml, new RegExp(`# State ${n}\\b`));
    assert.equal(chart.yaml, await textOf(chart.revisionId));
    return chart;
  };
  /** Erin's saves in Public that publish nothing, as before DG-561. */
  const quiet = createContentServices({
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence,
    ...compatibility,
  });
  const quietCreate = async (title, kind, yaml) =>
    (
      await quiet.create({
        actor: erin.actor,
        input: {
          folderId: assets,
          title,
          kind,
          yaml,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;
  const quietSave = async (id, yaml) => {
    const { head_revision_id, publication_id } = await row(id);
    await quiet.save({
      actor: erin.actor,
      documentId: id,
      input: {
        expectedRevisionId: head_revision_id,
        yaml,
        schemaVersion: "1",
        summary: "Save",
        ...(publication_id ? { reviewBasePublicationId: publication_id } : {}),
      },
      ifMatch: await etagOf("document", id),
      requestId: randomUUID(),
    });
  };

  await t.test(
    "DG-557: a document's own chart is shown, and published, as it was proposed",
    async () => {
      // Dana owns it; Carol writes in the folder and proposes her change.
      const plan = await create(dana, team, "Shown plan", "doc", "# Plan\n");
      const chart = await own(carol, plan, "Plan chart");
      await save(carol, chart, chartText(201));
      await save(carol, plan, `# Plan\n\n${placed(chart)}\n`);
      const proposal = await propose(carol, plan);
      await save(carol, chart, chartText(202));
      const shown = await shownCharts(dana, proposal);
      const seen = await onlyChart(shown, "published-with-this", 201);
      assert.equal(seen.documentId, chart);
      // Carol, its author, does not review it: she reads the same chart, and gets no fingerprint.
      const author = await shownCharts(carol, proposal);
      assert.deepEqual(author.charts, shown.charts);
      assert.equal(author.publishedChartsDigest, null);
      // Bob writes in the folder and reviews nothing; Zoe reads nothing in it.
      const refused = async (who, id) => {
        const response = await get(who, `proposals/${id}/charts`);
        assert.equal(response.status, 404, response.body);
        const { requestId: _, ...body } = response.json;
        assert.equal(typeof body.error, "string");
        assert.notEqual(body.error, "");
        return body;
      };
      const unknown = await refused(dana, randomUUID());
      for (const who of [bob, alice, zoe])
        assert.deepEqual(await refused(who, proposal.id), unknown);

      await approveShown(proposal, dana, shown);
      assert.equal((await row(chart)).published_revision_id, seen.revisionId);
      assert.deepEqual(await pinsOf((await row(plan)).published_revision_id), [
        seen.revisionId,
      ]);
      assert.deepEqual(await refused(dana, proposal.id), unknown);
    },
  );

  await t.test(
    "DG-557: an author who owns the document reviews it too, gets the fingerprint, and approves with it",
    async () => {
      const plan = await create(carol, team, "Own plan", "doc", "# Plan\n");
      const chart = await own(carol, plan, "Own plan chart");
      await save(carol, chart, chartText(203));
      await save(carol, plan, `# Plan\n\n${placed(chart)}\n`);
      const proposal = await propose(carol, plan);
      const shown = await shownCharts(carol, proposal);
      const seen = await onlyChart(shown, "published-with-this", 203);
      assert.deepEqual(shown, await shownCharts(dana, proposal));
      await approveShown(proposal, carol, shown);
      assert.equal((await row(chart)).published_revision_id, seen.revisionId);
    },
  );

  await t.test(
    "DG-557: a document whose own chart is in the Trash is not approved, and its reviewer is shown no such chart",
    async () => {
      const plan = await create(carol, team, "Lost plan", "doc", "# Lost\n");
      const chart = await own(carol, plan, "Lost chart");
      await save(carol, plan, `# Lost\n\n${placed(chart)}\n`);
      const proposal = await propose(carol, plan);
      // The database keeps a chart out of the Trash while its document is live, so only a write
      // past its guards makes this.
      const lose = (at) =>
        fixture(
          "UPDATE documents SET deleted_at=$2,version=version+1 WHERE id=$1",
          [chart, at],
        );
      await lose(new Date());
      const before = [await row(plan), await row(chart)];
      for (const who of [dana, carol])
        assert.deepEqual((await shownCharts(who, proposal)).charts, [
          { position: 0, state: "cannot-be-shown", readsTable: false },
        ]);
      // Nobody reads a chart in the Trash, so the refusal names none: 409 `conflict`.
      await assert.rejects(approve(proposal), (error) => {
        assert.equal(error.code, "dependency-unpublished", error.stack);
        assert.equal(error.followed, true);
        assert.equal(error.reference, undefined);
        return true;
      });
      assert.deepEqual([await row(plan), await row(chart)], before);
      assert.equal(
        (
          await review.proposal({
            actor: dana.actor,
            proposalId: proposal.id,
          })
        ).value.status,
        "submitted",
      );
      await lose(null);
      await approve(proposal);
      assert.notEqual((await row(chart)).publication_id, null);
    },
  );

  await t.test(
    "DG-557: a suggestion older than the chart's publication is shown, and published, with the newer one",
    async () => {
      const guide = await create(
        erin,
        assets,
        "Shown guide",
        "doc",
        "# Guide\n\nOne.\n\nTwo.\n",
      );
      const chart = await own(erin, guide, "Guide chart");
      const text = `# Guide\n\nOne.\n\nTwo.\n\n${placed(chart)}\n`;
      await save(erin, guide, text);
      await isPublished(guide);
      const copy = await copyOf(carol, guide);
      await save(
        carol,
        copy,
        (await textOf((await row(copy)).head_revision_id)).replace(
          "One.",
          "One, by Carol.",
        ),
      );
      const proposal = await proposeCopy(carol, copy, guide);
      ok(await saveHttp(erin, chart, chartText(211)), 201);
      const newer = await isPublished(chart);
      assert.notEqual(
        (await row(guide)).publication_id,
        proposal.expectedPublicationId,
      );
      const shown = await shownCharts(erin, proposal);
      const seen = await onlyChart(shown, "already-published", 211);
      assert.equal(seen.revisionId, newer.published_revision_id);
      await approveShown(proposal, erin, shown);
      const after = await row(guide);
      assert.match(await publishedText(guide), /One, by Carol\./);
      assert.deepEqual(await pinsOf(after.published_revision_id), [
        seen.revisionId,
      ]);
      assert.equal((await row(chart)).publication_id, newer.publication_id);
    },
  );

  /**
   * Carol's suggestion for a Public guide of Erin's with a chart, older than the guide: `mine`
   * changes its text in her copy, `theirs` Erin's afterwards, and the chart is published again.
   */
  const olderSuggestion = async (title, yaml, { mine, theirs, between }) => {
    const guide = await create(erin, assets, title, "doc", yaml);
    const chart = await own(erin, guide, "Its chart");
    const published = async () => textOf((await row(guide)).head_revision_id);
    await save(erin, guide, `${await published()}\n${placed(chart)}\n`);
    await isPublished(guide);
    const copy = await copyOf(carol, guide);
    await save(
      carol,
      copy,
      mine(await textOf((await row(copy)).head_revision_id)),
    );
    const proposal = await proposeCopy(carol, copy, guide);
    await between?.(guide);
    if (theirs) await save(erin, guide, theirs(await published()));
    ok(await saveHttp(erin, chart, chartText(212)), 201);
    await isPublished(chart);
    assert.notEqual(
      (await row(guide)).publication_id,
      proposal.expectedPublicationId,
    );
    return { guide, chart, copy, proposal };
  };
  /** `who` is shown no fingerprint, their approval is refused as `code`, and nothing is written. */
  const notApproved = async (who, { guide, chart, copy, proposal }, code) => {
    const stored = async () => [
      await row(guide),
      await row(chart),
      await row(copy),
      (await review.proposal({ actor: who.actor, proposalId: proposal.id }))
        .value.status,
      await authors(guide),
      await authors(chart),
    ];
    const before = await stored();
    const shown = await shownCharts(who, proposal);
    assert.equal(shown.publishedChartsDigest, null);
    assert.equal(shown.total, 1);
    assert.deepEqual(await stored(), before);
    await assert.rejects(approve(proposal, who), (error) => {
      assert.equal(error.code, code, error.stack);
      return true;
    });
    assert.deepEqual(await stored(), before);
  };

  await t.test(
    "DG-557: a suggestion that merges into no valid text has no fingerprint, and is not approved",
    async () => {
      // Each text is valid, and together they name one field twice.
      const fields = ["a", "b", "c", "d", "e"].map((name) => `${name}: 1\n`);
      const suggested = await olderSuggestion(
        "Twice guide",
        `---\n${fields.join("")}---\n\n# Guide\n`,
        {
          mine: (text) => text.replace("e: 1\n", "e: 1\nowner: Carol\n"),
          theirs: (text) => text.replace("a: 1\n", "a: 1\nowner: Erin\n"),
        },
      );
      await notApproved(erin, suggested, "merge-conflict");
    },
  );

  await t.test(
    "DG-557: who owns a Public document and may not change it has no fingerprint for a merge, and does not approve it",
    async () => {
      // Alice only reads Public, and Erin hands the guide over to her.
      const suggested = await olderSuggestion(
        "Handed guide",
        "# Guide\n\nOne.\n\nTwo.\n",
        {
          mine: (text) => text.replace("One.", "One, by Carol."),
          between: async (guide) => ok(await setOwner(erin, guide, alice)),
        },
      );
      await notApproved(alice, suggested, "conflict");
      // Erin may change it: the same suggestion has one for her, and she approves with it.
      const shown = await shownCharts(erin, suggested.proposal);
      await onlyChart(shown, "already-published", 212);
      await approveShown(suggested.proposal, erin, shown);
      assert.match(await publishedText(suggested.guide), /One, by Carol\./);
    },
  );

  await t.test(
    "DG-557: the chart of a copy is shown as it was proposed, and published as the original's",
    async () => {
      for (const kind of ["doc", "whiteboard"]) {
        const board = kind === "whiteboard",
          text = (id) =>
            board ? boardText(id) : `# Report\n\n${placed(id)}\n`;
        const report = await create(
          bob,
          team,
          `Shown report, ${kind}`,
          kind,
          board ? boardText() : "# Report\n",
        );
        await publish(report);
        const copy = await copyOf(carol, report);
        const mine = await own(carol, copy, "Mine");
        await save(carol, mine, chartText(221));
        await save(carol, copy, text(mine));
        const proposal = await proposeCopy(carol, copy, report);
        await save(carol, mine, chartText(222));
        const shown = await shownCharts(dana, proposal);
        const seen = await onlyChart(shown, "published-with-this", 221);
        assert.equal(seen.documentId, mine);
        // Carol owns the copy, not the report: she reviews nothing and gets no fingerprint.
        const author = await shownCharts(carol, proposal);
        assert.deepEqual(author.charts, shown.charts);
        assert.equal(author.publishedChartsDigest, null);
        await approveShown(proposal, dana, shown);
        const added = await linkOf(mine);
        assert.deepEqual(await chartsOf(report), [added]);
        assert.equal(await publishedText(added), seen.yaml);
      }
    },
  );

  await t.test(
    "DG-557: an unpublished library chart in Public is shown, and published, at its latest state",
    async () => {
      const chart = await quietCreate("Shown trend", "chart", chartText(231));
      const note = await quietCreate(
        "Shown note",
        "doc",
        `# Note\n\n${placed(chart)}\n`,
      );
      const pinned = await pinsOf((await row(note)).head_revision_id);
      assert.deepEqual(pinned, [(await row(chart)).head_revision_id]);
      await quietSave(chart, chartText(232));
      const proposal = await propose(erin, note);
      const before = await shownCharts(erin, proposal);
      await onlyChart(before, "published-with-this", 232);

      // Saved again after it was shown: a conflict, and nothing is published.
      await quietSave(chart, chartText(233));
      await assert.rejects(
        approveShown(proposal, erin, before),
        (e) => e.code === "conflict",
      );
      for (const id of [chart, note])
        assert.equal((await row(id)).publication_id, null);

      const shown = await shownCharts(erin, proposal);
      assert.notEqual(
        shown.publishedChartsDigest,
        before.publishedChartsDigest,
      );
      const seen = await onlyChart(shown, "published-with-this", 233);
      assert.notEqual(seen.revisionId, pinned[0]);
      await approveShown(proposal, erin, shown);
      assert.equal((await row(chart)).published_revision_id, seen.revisionId);
      assert.deepEqual(await pinsOf((await row(note)).published_revision_id), [
        seen.revisionId,
      ]);
    },
  );

  await t.test(
    "DG-557: another chart's draft is shown as that chart is published, or the approval is refused",
    async () => {
      const chart = await create(
        bob,
        team,
        "Shown figure",
        "chart",
        chartText(241),
      );
      await publish(chart);
      const was = await row(chart);
      await save(bob, chart, chartText(242));
      const memo = await create(
        bob,
        team,
        "Shown memo",
        "doc",
        `# Memo\n\n${placed(chart)}\n`,
      );
      const proposal = await propose(bob, memo);
      const shown = await shownCharts(dana, proposal);
      const seen = await onlyChart(shown, "already-published", 241);
      assert.equal(seen.revisionId, was.published_revision_id);
      await approveShown(proposal, dana, shown);
      assert.equal((await row(chart)).publication_id, was.publication_id);
      assert.deepEqual(await pinsOf((await row(memo)).published_revision_id), [
        seen.revisionId,
      ]);

      const never = await create(
        bob,
        team,
        "Never published",
        "chart",
        chartText(243),
      );
      const other = await create(
        bob,
        team,
        "Shown other memo",
        "doc",
        `# Memo\n\n${placed(never)}\n`,
      );
      const waiting = await propose(bob, other),
        answer = await shownCharts(dana, waiting);
      assert.deepEqual(answer.charts, [
        { position: 0, state: "not-published", readsTable: false },
      ]);
      await assert.rejects(
        approveShown(waiting, dana, answer),
        (e) => e.code === "dependency-unpublished",
      );
      assert.equal((await row(other)).publication_id, null);
    },
  );

  await t.test(
    "DG-557: a linked chart published again after it was shown refuses the approval, and is then shown as its readers get it",
    async () => {
      const chart = await create(
        bob,
        team,
        "Linked figure",
        "chart",
        chartText(244),
      );
      await publish(chart);
      const memo = await create(
        bob,
        team,
        "Linked memo",
        "doc",
        `# Memo\n\n${placed(chart)}\n`,
      );
      const proposal = await propose(bob, memo);
      const before = await shownCharts(dana, proposal);
      await onlyChart(before, "already-published", 244);

      await save(bob, chart, chartText(245));
      await publish(chart);
      const stored = async () => [
        await row(memo),
        await row(chart),
        (await review.proposal({ actor: dana.actor, proposalId: proposal.id }))
          .value.status,
        await authors(memo),
        await authors(chart),
      ];
      const was = await stored();
      await assert.rejects(approveShown(proposal, dana, before), (e) => {
        assert.equal(e.code, "conflict", e.stack);
        return true;
      });
      assert.deepEqual(await stored(), was);
      assert.equal(was[0].publication_id, null);

      const shown = await shownCharts(dana, proposal);
      assert.notEqual(
        shown.publishedChartsDigest,
        before.publishedChartsDigest,
      );
      const seen = await onlyChart(shown, "already-published", 245);
      assert.equal(seen.revisionId, was[1].published_revision_id);
      await approveShown(proposal, dana, shown);
      await isPublished(memo);
      // The approval of the memo publishes no chart.
      assert.deepEqual(await row(chart), was[1]);
    },
  );

  await t.test(
    "DG-557: an approval of a board and a save of its chart at the same moment do not wait for each other",
    async () => {
      // The save locks its chart before the board: the chart's ID sorts first.
      let board, chart;
      do {
        board = await create(
          bob,
          plans,
          "Busy board",
          "whiteboard",
          boardText(),
        );
        chart = await own(bob, board, "Busy chart");
      } while (chart > board);
      await save(bob, board, boardText(chart));
      const proposal = await propose(bob, board);
      const waiting = async (n) => {
        for (const end = Date.now() + 1500; Date.now() < end;) {
          const { rows } = await db.query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND pid<>pg_backend_pid()",
          );
          if (rows[0].n >= n) return;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        assert.fail(`no ${n} transactions wait for a lock`);
      };
      /** PostgreSQL's own code for what ended it, or null. */
      const databaseCode = ({ reason }) => {
        for (let e = reason; e; e = e.cause)
          if (/^[0-9A-Z]{5}$/.test(e.code ?? "")) return e.code;
        return null;
      };
      // A third connection holds the board until the approval waits for it, and the save
      // behind it. Then both go on.
      const gate = new pg.Client({ connectionString: url.href });
      await gate.connect();
      let ended;
      try {
        await gate.query("BEGIN");
        await gate.query("SELECT id FROM documents WHERE id=$1 FOR UPDATE", [
          board,
        ]);
        const approval = approve(proposal);
        approval.catch(() => {});
        await waiting(1);
        const saved = save(bob, chart, chartText(290));
        saved.catch(() => {});
        await waiting(2);
        await gate.query("COMMIT");
        ended = await Promise.allSettled([approval, saved]);
      } finally {
        await gate.end();
      }
      // With the board locked first and the chart later, one of them ends with 40P01.
      assert.deepEqual(ended.map(databaseCode), [null, null]);
      assert.equal(ended[0].status, "fulfilled", String(ended[0].reason));
      assert.ok((await row(board)).publication_id);
      // The save came second: the approval raised the chart's version, which the save's ETag
      // names, and that is compared before its head (`requireIfMatch`).
      assert.equal(ended[1].status, "rejected");
      assert.equal(
        ended[1].reason.code,
        "precondition-failed",
        String(ended[1].reason),
      );
    },
  );

  const planOf = async (folderId, body = {}) =>
    ok(
      await http(carol, "POST", `/api/v1/folders/${folderId}/publish-preview`, {
        body,
      }),
    );
  const actions = (plan) =>
    Object.fromEntries(plan.items.map((i) => [i.title, i.action]));
  const blocked = (plan) =>
    plan.blockers.map((b) => [b.code, b.title ?? null]).sort();
  /**
   * Carol asks for her folder to be published, and Erin approves. Once Carol
   * owns the Public copies, her request is approved as it is made.
   */
  async function publishFolder(sourceFolderId, first) {
    const asked = await http(carol, "POST", "/api/v1/folder-publications", {
      body: {
        sourceFolderId,
        ...(first ? { destinationFolderId: assets } : {}),
      },
    });
    const { id, status } = ok(asked, 201);
    assert.equal(status, first ? "submitted" : "approved");
    if (first) {
      const response = await call(
        port,
        `/api/v1/folder-publications/${id}/approve`,
        {
          method: "POST",
          headers: {
            Cookie: `__Host-atlas_session=${erin.token}`,
            Origin: ORIGIN,
            "X-CSRF-Token": erin.csrf,
            "If-Match": asked.headers.etag,
            "Idempotency-Key": randomUUID(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ comment: "Approved." }),
        },
      );
      assert.ok([200, 201].includes(response.status), response.body);
    }
    assert.equal(
      (
        await db.query("SELECT status FROM folder_publications WHERE id=$1", [
          id,
        ])
      ).rows[0].status,
      "approved",
    );
  }

  await t.test(
    "a published folder takes each document's own charts along, and a changed chart again",
    async () => {
      const source = await carolFolder("Quarter");
      const note = await create(carol, source, "Note", "doc", "# Note\n"),
        board = await create(carol, source, "Wall", "whiteboard", boardText());
      const noteChart = await own(carol, note, "Note chart"),
        spare = await own(carol, note, "Spare chart"),
        wallChart = await own(carol, board, "Wall chart");
      await save(carol, noteChart, chartText(81));
      await save(carol, wallChart, chartText(82));
      await save(carol, note, `# Note\n\n${placed(noteChart)}\n`);
      await save(carol, board, boardText(wallChart));

      const plan = await planOf(source, { destinationFolderId: assets });
      assert.deepEqual(plan.blockers, []);
      assert.deepEqual(actions(plan), {
        Note: "create",
        "Note chart": "create",
        Wall: "create",
        "Wall chart": "create",
      });
      await publishFolder(source, true);
      const notePublic = await linkOf(note),
        boardPublic = await linkOf(board),
        noteChartPublic = await linkOf(noteChart),
        wallChartPublic = await linkOf(wallChart);
      assert.deepEqual(await chartsOf(notePublic), [noteChartPublic]);
      assert.deepEqual(await chartsOf(boardPublic), [wallChartPublic]);
      assert.equal(await linkOf(spare), null);
      const first = await publicChart(noteChartPublic, notePublic, 81);
      await publicChart(wallChartPublic, boardPublic, 82);
      assert.deepEqual(
        await pinsOf((await row(notePublic)).published_revision_id),
        [first.published_revision_id],
      );
      assert.ok((await publishedText(notePublic)).includes(noteChartPublic));
      const wall = await publishedText(boardPublic);
      assert.ok(wall.includes(wallChartPublic) && !wall.includes(wallChart));

      // Nothing changed: nothing would be published.
      assert.deepEqual(
        [...new Set(Object.values(actions(await planOf(source))))],
        ["unchanged"],
      );

      // Only the charts change; their documents go again with them.
      await save(carol, noteChart, chartText(83));
      await save(carol, wallChart, chartText(84));
      const again = await planOf(source);
      assert.deepEqual(again.blockers, []);
      assert.deepEqual(actions(again), {
        Note: "update",
        "Note chart": "update",
        Wall: "update",
        "Wall chart": "update",
      });
      await publishFolder(source, false);
      assert.deepEqual(await chartsOf(notePublic), [noteChartPublic]);
      const second = await publicChart(noteChartPublic, notePublic, 83);
      await publicChart(wallChartPublic, boardPublic, 84);
      assert.deepEqual(
        await pinsOf((await row(notePublic)).published_revision_id),
        [second.published_revision_id],
      );
      assert.deepEqual(
        [...new Set(Object.values(actions(await planOf(source))))],
        ["unchanged"],
      );

      // A chart that a single approval brought to Public is the same one for
      // the folder.
      const late = await own(carol, note, "Late chart");
      await save(carol, late, chartText(85));
      await save(
        carol,
        note,
        `# Note\n\n${placed(noteChart)}\n\n${placed(late)}\n`,
      );
      await approve(await proposeCopy(carol, note, notePublic), erin);
      const latePublic = await linkOf(late);
      await publicChart(latePublic, notePublic, 85);
      await save(carol, late, chartText(86));
      const last = await planOf(source);
      assert.deepEqual(last.blockers, []);
      assert.equal(actions(last)["Late chart"], "update");
      assert.equal(actions(last).Note, "update");
      await publishFolder(source, false);
      assert.deepEqual(await chartsOf(notePublic), [
        noteChartPublic,
        latePublic,
      ]);
      await publicChart(latePublic, notePublic, 86);
      await publicChart(noteChartPublic, notePublic, 83);
    },
  );

  // Red when `publishPlacedOwned` (review-services.mjs) takes `placedRevision` for a folder
  // publication too, instead of the revisions it names (`named`): the draft is published.
  await t.test(
    "DG-557: a folder published again never publishes the draft of a whiteboard's Public chart",
    async () => {
      const source = await carolFolder("Drafted wall folder"),
        board = await create(
          carol,
          source,
          "Drafted wall",
          "whiteboard",
          boardText(),
        ),
        chart = await own(carol, board, "Wall chart");
      await save(carol, chart, chartText(261));
      await save(carol, board, boardText(chart));
      await publishFolder(source, true);
      const boardPublic = await linkOf(board),
        chartPublic = await linkOf(chart);
      await publicChart(chartPublic, boardPublic, 261);

      // Somebody's draft on top of the Public chart, which nobody reviewed.
      await quietSave(chartPublic, chartText(262));
      await publicChart(chartPublic, boardPublic, 261);
      const draftStays = async () =>
        assert.match(
          await textOf((await row(chartPublic)).head_revision_id),
          /# State 262\b/,
        );

      // The chart goes again with its whiteboard: as it was asked for.
      await save(carol, chart, chartText(263));
      await publishFolder(source, false);
      await publicChart(chartPublic, boardPublic, 263);
      await draftStays();

      // Only the whiteboard changes: its chart stays as it is public.
      const before = (await row(chartPublic)).publication_id;
      await save(carol, board, `${boardText(chart).trimEnd()}\n# Changed\n`);
      assert.deepEqual(actions(await planOf(source)), {
        "Drafted wall": "update",
        "Wall chart": "unchanged",
      });
      await publishFolder(source, false);
      assert.match(await publishedText(boardPublic), /# Changed/);
      assert.equal((await row(chartPublic)).publication_id, before);
      await draftStays();
    },
  );

  await t.test(
    "DG-557: the charts of a document of a requested folder are shown as its approval publishes them",
    async () => {
      const source = await carolFolder("Shown folder");
      const note = await create(carol, source, "Shown note", "doc", "# Note\n"),
        board = await create(
          carol,
          source,
          "Shown wall",
          "whiteboard",
          boardText(),
        );
      const noteChart = await own(carol, note, "Note chart"),
        wallChart = await own(carol, board, "Wall chart");
      await save(carol, noteChart, chartText(251));
      await save(carol, wallChart, chartText(252));
      await save(carol, note, `# Note\n\n${placed(noteChart)}\n`);
      await save(carol, board, boardText(wallChart));
      const asked = await http(carol, "POST", "/api/v1/folder-publications", {
        body: { sourceFolderId: source, destinationFolderId: assets },
      });
      const { id, status } = ok(asked, 201);
      assert.equal(status, "submitted");
      const path = (documentId) =>
        `folder-publications/${id}/items/${documentId}/charts`;
      const seen = [];
      for (const [documentId, chart, n] of [
        [note, noteChart, 251],
        [board, wallChart, 252],
      ]) {
        const shown = ok(await get(erin, path(documentId)));
        assert.equal(shown.publishedChartsDigest, null);
        const one = await onlyChart(shown, "published-with-this", n);
        assert.equal(one.documentId, chart);
        assert.deepEqual(
          ok(await get(carol, path(documentId))).charts,
          shown.charts,
        );
        seen.push([chart, one.yaml]);
      }
      for (const [who, documentId] of [
        [zoe, note],
        [erin, randomUUID()],
      ])
        assert.equal((await get(who, path(documentId))).status, 404);

      const response = await call(
        port,
        `/api/v1/folder-publications/${id}/approve`,
        {
          method: "POST",
          headers: {
            Cookie: `__Host-atlas_session=${erin.token}`,
            Origin: ORIGIN,
            "X-CSRF-Token": erin.csrf,
            "If-Match": asked.headers.etag,
            "Idempotency-Key": randomUUID(),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ comment: "Approved." }),
        },
      );
      assert.ok([200, 201].includes(response.status), response.body);
      for (const [chart, yaml] of seen)
        assert.equal(await publishedText(await linkOf(chart)), yaml);
      assert.equal((await get(erin, path(note))).status, 404);
    },
  );

  await t.test(
    "a chart with errors leaves its document out of the folder's publication, and nothing else",
    async () => {
      const source = await carolFolder("Broken");
      // A private draft, the only kind of document that is stored with errors.
      const { id: note } = await store.transaction((tx) =>
        tx.documents.createWithRevision({
          folderId: source,
          ownerId: carol.actor.id,
          title: "With it",
          kind: "doc",
          visibility: "private",
          revision: {
            sourceBytes: Buffer.from("# With\n"),
            actorId: carol.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: fixtureAudit(carol),
        }),
      );
      await create(carol, source, "Without it", "doc", "# Without\n");
      const chart = await own(carol, note, "Broken chart");
      await save(carol, note, `# With\n\n${placed(chart)}\n`);
      await store.transaction(async (tx) => {
        const d = await tx.documents.get(chart);
        await tx.documents.append({
          documentId: chart,
          expectedHeadRevisionId: d.headRevisionId,
          expectedVersion: d.version,
          revision: {
            sourceBytes: Buffer.from("chart: nonsense\n"),
            actorId: carol.actor.id,
            valid: false,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: fixtureAudit(carol),
        });
      });
      const plan = await planOf(source, { destinationFolderId: assets });
      assert.deepEqual(actions(plan), { "Without it": "create" });
      assert.deepEqual(blocked(plan), [
        ["draft-errors", "Broken chart"],
        ["uses-left-out", "With it"],
      ]);
    },
  );

  await t.test("no list or search names an owned chart", async () => {
    // A chart of the library with the same words, which each of them names.
    const library = await create(
      bob,
      team,
      "Revenue library",
      "chart",
      chartText(12),
    );
    await publish(library);
    for (const who of [bob, alice])
      for (const path of [
        `documents?view=shared-drafts&folderId=${team}`,
        `documents?view=shared-drafts`,
        `library?folderId=${team}`,
        `library`,
        `search?query=Revenue`,
      ]) {
        const response = await get(who, path);
        ok(response);
        const ids = response.json.items.map((i) => i.id ?? i.documentId);
        if (who === bob || !path.startsWith("documents"))
          assert.ok(ids.includes(library), `${path}: ${response.body}`);
        for (const id of [revenue, removed])
          assert.ok(!ids.includes(id), `${path}: ${response.body}`);
      }
  });

  await t.test(
    "an operator's export holds the charts and names the document of each",
    async () => {
      const { items } = await createOperatorExportServices({
        store,
        tenantId,
        clock: Date.now,
        ...compatibility,
      }).preview({
        actor: dana.actor,
        folderId: team,
        requestId: randomUUID(),
      });
      const { rows } = await db.query(
        "SELECT id,parent_document_id FROM documents WHERE folder_id=$1 AND deleted_at IS NULL AND visibility='shared'",
        [team],
      );
      const parents = new Map(
        items.map((i) => [i.documentId, i.parentDocumentId ?? null]),
      );
      for (const r of rows)
        assert.equal(parents.get(r.id), r.parent_document_id, r.id);
      assert.equal(parents.get(revenue), report);
      assert.equal(parents.get(report), null);
    },
  );

  await t.test(
    "on its own an owned chart is not moved, trashed, handed over or shared",
    async () => {
      ownedOnly(await move(dana, "document", revenue, plans));
      ownedOnly(await trash(dana, "document", revenue));
      ownedOnly(await setOwner(dana, revenue, dana));
      ownedOnly(
        await http(dana, "PUT", `/api/v1/documents/${revenue}/access`, {
          ifMatch: await etagOf("document", revenue),
          body: { grants: [] },
        }),
      );
      const now = await row(revenue);
      assert.equal(now.folder_id, team);
      assert.equal(now.owner_id, bob.actor.id);
      assert.equal(now.trashed, false);
      // A reader is refused as for any chart, and learns nothing more.
      const response = await trash(alice, "document", revenue);
      assert.ok([403, 404].includes(response.status), response.body);
      assert.ok(!response.body.includes("belongs to"));
    },
  );

  const charts = [revenue, removed].sort();
  const agree = async (expected) => {
    for (const id of [report, ...charts]) {
      const now = await row(id);
      for (const [key, value] of Object.entries(expected))
        assert.equal(now[key], value, `${id} ${key}`);
    }
    for (const id of charts)
      assert.equal((await row(id)).parent_document_id, report);
  };
  const went = async (action, details = {}) => {
    for (const id of charts) {
      const entry = (await auditOf(id, action)).at(-1);
      assert.ok(entry, `${action} of ${id} is recorded`);
      assert.equal(entry.details.withDocumentId, report);
      for (const [key, value] of Object.entries(details))
        assert.equal(entry.details[key], value);
    }
  };

  await t.test("a moved document takes its charts along", async () => {
    ok(await move(dana, "document", report, plans));
    await agree({ folder_id: plans });
    await went("resource.move");
    ok(await get(alice, `documents/${revenue}/published`));
    ok(await move(dana, "document", report, team));
    await agree({ folder_id: team });
  });

  await t.test(
    "a new owner of the document owns its charts; who wrote what stays",
    async () => {
      const before = [await authors(revenue), await authors(removed)];
      const published = (
        await db.query(
          "SELECT * FROM publications WHERE document_id=$1 ORDER BY id",
          [revenue],
        )
      ).rows;
      assert.ok(before.flat().every((r) => r.actor_id === bob.actor.id));
      ok(await setOwner(dana, report, dana));
      await agree({ owner_id: dana.actor.id });
      await went("document.owner.manage", {
        ownerId: dana.actor.id,
        was: bob.actor.id,
      });
      assert.deepEqual(
        [await authors(revenue), await authors(removed)],
        before,
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT * FROM publications WHERE document_id=$1 ORDER BY id",
            [revenue],
          )
        ).rows,
        published,
      );
      ok(await setOwner(dana, report, bob));
      await agree({ owner_id: bob.actor.id });
    },
  );

  await t.test(
    "the Trash takes the charts with the document as one entry, and a restore brings them back",
    async () => {
      ok(await trash(dana, "document", report), 204);
      await agree({ trashed: true, deleted_with_folder_id: null });
      await went("document.delete");
      const entries = ok(await get(dana, "deleted-documents?limit=100")).items;
      assert.ok(entries.some((d) => d.id === report));
      assert.ok(!entries.some((d) => charts.includes(d.id)));
      // Nobody reads the charts of a document in the Trash.
      for (const who of [alice, bob, dana])
        for (const path of [
          `documents/${revenue}`,
          `documents/${revenue}/published`,
          `publications/${revenueNew}`,
          `publications/${revenueNew}/snapshot`,
          ...reads(revenue, second),
        ])
          await refuses(who, path);
      // Alone it is no entry of the Trash, so there is nothing to restore.
      const alone = await restore(dana, "document", revenue);
      assert.equal(alone.status, 404, alone.body);
      assert.equal((await row(revenue)).trashed, true);
      ok(await restore(dana, "document", report));
      await agree({ trashed: false });
      await went("document.restore");
      ok(await get(alice, `publications/${revenueOld}/snapshot`));
      await refuses(alice, `documents/${revenue}/revisions/${draft}`);
    },
  );

  await t.test(
    "another published document still names the chart of a document in the Trash",
    async () => {
      const source = await create(bob, team, "Source", "doc", "# Source\n"),
        chart = await own(bob, source, "Costs");
      await save(bob, source, `# Source\n\n${placed(chart)}\n`);
      await publish(source);
      const chartPublication = (await row(chart)).publication_id;
      const brief = await create(
        bob,
        team,
        "Brief",
        "doc",
        `# Brief\n\n${placed(chart)}\n`,
      );
      const briefPublication = await publish(brief);
      const part = async () => {
        const { embeds } = ok(
          await get(
            alice,
            `publications/${briefPublication}/references?view=approved`,
          ),
        );
        assert.equal(embeds.length, 1);
        assert.equal(embeds[0].target?.documentId, chart, embeds[0].status);
        assert.equal(embeds[0].target.publicationId, chartPublication);
        return embeds[0].status;
      };
      assert.equal(await part(), "published");
      ok(await trash(dana, "document", source), 204);
      assert.equal((await row(chart)).trashed, true);
      assert.equal(await part(), "withdrawn");
      await refuses(alice, `publications/${chartPublication}/snapshot`);
      ok(await restore(dana, "document", source));
      assert.equal(await part(), "published");
    },
  );

  await t.test(
    "a folder takes documents and charts to the Trash, back, and to another place",
    async () => {
      ok(await move(dana, "document", report, plans));
      ok(await trash(dana, "folder", plans), 204);
      await agree({ trashed: true, deleted_with_folder_id: plans });
      ok(await restore(dana, "folder", plans));
      await agree({ trashed: false, deleted_with_folder_id: null });
      const archive = await folder("Archive", team);
      ok(await move(dana, "folder", plans, archive));
      await agree({ folder_id: plans });
      ok(await get(alice, `publications/${revenueNew}/snapshot`));
      ok(await move(dana, "document", report, team));
    },
  );

  await t.test(
    "someone else's unpublished chart draft is not exposed by a move of the document",
    async () => {
      const wide = await folder("Wide", null, [
        ...members,
        [zoe, "contributor"],
      ]);
      const note = await create(dana, team, "Note", "doc", "# Note\n");
      const plain = await create(dana, team, "Plain", "doc", "# Plain\n");
      const chart = await own(bob, note, "Bob's chart");
      const response = await move(dana, "document", note, wide);
      assert.ok([403, 409].includes(response.status), response.body);
      for (const id of [note, chart])
        assert.equal((await row(id)).folder_id, team);
      // Without Bob's chart the same move passes.
      ok(await move(dana, "document", plain, wide));
      assert.equal((await row(plain)).folder_id, wide);
    },
  );

  /** A chart made in `parentId` over the API; `n` is the state it shows. */
  const make = async (who, parentId, title, n = 12) =>
    http(who, "POST", "/api/v1/documents", {
      body: {
        parentDocumentId: parentId,
        title,
        kind: "chart",
        yaml: chartText(n),
        schemaVersion: "1",
        dependencySelections: [],
      },
    });
  const localCopy = (who, id, parentDocumentId, revisionId) =>
    http(who, "POST", `/api/v1/documents/${id}/local-copy`, {
      body: { parentDocumentId, revisionId },
    });
  const toLibrary = async (who, id) =>
    http(who, "POST", `/api/v1/documents/${id}/move-to-library`, {
      ifMatch: await etagOf("document", id),
      body: {},
    });
  const refusedWith = (response, refusal) => {
    assert.equal(response.status, 409, response.body);
    assert.equal(response.json.error, OWNED_CHART_REFUSALS[refusal]);
  };
  const notFound = (response) =>
    assert.equal(response.status, 404, response.body);
  const shares = async (who, id, to, role) =>
    ok(
      await http(who, "PUT", `/api/v1/documents/${id}/access`, {
        ifMatch: (await get(who, `documents/${id}/access`)).headers.etag,
        body: {
          grants: [
            {
              principal: {
                type: "user",
                tenantId,
                objectId: to.actor.objectId,
              },
              role,
            },
          ],
        },
      }),
    );

  await t.test(
    "a chart is created in the document by whoever may change it, and by nobody else",
    async () => {
      const brief = await create(carol, team, "Brief", "doc", "# Brief\n");
      const made = ok(await make(bob, brief, "Brief chart", 81), 201);
      assert.equal(made.parentDocumentId, brief);
      assert.equal(made.ownerId, carol.actor.id);
      assert.equal(made.folderId, team);
      assert.deepEqual(
        (await authors(made.id)).map((r) => r.actor_id),
        [bob.actor.id],
      );
      assert.equal(
        ok(await get(bob, `documents/${made.id}`)).parentDocumentId,
        brief,
      );
      for (const who of [alice, zoe])
        notFound(await make(who, brief, "Not theirs"));
      const diagram = await create(
        bob,
        team,
        "No charts here",
        "diagram",
        'diagram: "1"\ntitle: No charts here\nkind: architecture\nnodes:\n  - id: a\n',
      );
      for (const parent of [diagram, made.id])
        assert.equal((await make(bob, parent, "Nowhere")).status, 400);
      assert.deepEqual(await chartsOf(brief), [made.id]);

      // With the document's own sharing: make a chart, but not add to the folder.
      await shares(dana, brief, zoe, "contributor");
      const hers = ok(await make(zoe, brief, "Zoe's chart"), 201);
      assert.equal(hers.ownerId, carol.actor.id);
      refusedWith(await toLibrary(zoe, hers.id), "folder");
      assert.equal((await row(hers.id)).parent_document_id, brief);

      // In a Personal folder and in a private copy.
      const own = await create(carol, carolHome, "Mine", "doc", "# Mine\n");
      ok(await make(carol, own, "My chart"), 201);
      notFound(await make(bob, own, "Not Bob's"));
      const copy = await copyOf(carol, report);
      const inCopy = ok(await make(carol, copy, "In my copy"), 201);
      assert.equal(inCopy.visibility, "private");
      notFound(await make(bob, copy, "Not Bob's"));
      refusedWith(await toLibrary(carol, inCopy.id), "private-copy");
    },
  );

  await t.test(
    "a local copy has the chosen revision's text and no tie to its source",
    async () => {
      const target = await create(bob, team, "Target", "doc", "# Target\n");
      const source = await create(
        bob,
        team,
        "Shared numbers",
        "chart",
        chartText(82),
      );
      const old = (await row(source)).head_revision_id;
      await publish(source);
      const newer = await save(bob, source, chartText(83));
      const made = ok(await localCopy(bob, source, target, old), 201);
      assert.equal(made.title, "Shared numbers");
      assert.equal(made.parentDocumentId, target);
      assert.equal(
        await textOf((await row(made.id)).head_revision_id),
        await textOf(old),
      );
      const before = await row(source);
      await save(bob, made.id, chartText(84));
      assert.deepEqual(await row(source), before);

      // A reader copies what they read into their own document, not a draft.
      const own = await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: plans,
            tenantId,
            principalType: "user",
            objectId: alice.actor.objectId,
            role: "contributor",
          }),
        { policyMutation: true },
      );
      assert.ok(own);
      const hers = await create(alice, plans, "Alice's", "doc", "# Alice\n");
      ok(await localCopy(alice, source, hers, old), 201);
      notFound(await localCopy(alice, source, hers, newer));
      notFound(await localCopy(alice, source, target, old));
      assert.equal((await chartsOf(hers)).length, 1);
      // Another document's own chart too, and nothing but a chart.
      ok(await localCopy(bob, revenue, target, second), 201);
      assert.equal(
        (
          await localCopy(
            bob,
            report,
            target,
            (await row(report)).head_revision_id,
          )
        ).status,
        400,
      );
    },
  );

  await t.test(
    "a chart moved to the library keeps its ID, history and references",
    async () => {
      const paper = await create(bob, team, "Paper", "doc", "# Paper\n");
      const chart = ok(await make(bob, paper, "Paper chart", 85), 201).id;
      await save(bob, paper, `# Paper\n\n${placed(chart)}\n`);
      await publish(paper);
      await shares(dana, paper, zoe, "reader");
      // Shared on its own, a document opens as saved; today its published read
      // needs access to the folder. The chart answers both as the document.
      for (const id of [paper, chart]) {
        ok(await get(zoe, `documents/${id}`));
        notFound(await get(zoe, `documents/${id}/published`));
      }
      const before = [await row(chart), await row(paper)];
      const history = await authors(chart);

      for (const who of [alice, zoe]) notFound(await toLibrary(who, chart));
      const path = `/api/v1/documents/${chart}/move-to-library`;
      assert.equal((await http(bob, "POST", path, { body: {} })).status, 428);
      assert.equal(
        (
          await http(bob, "POST", path, {
            ifMatch: await etagOf("document", paper),
            body: {},
          })
        ).status,
        412,
      );
      assert.deepEqual([await row(chart), await row(paper)], before);

      const moved = await toLibrary(bob, chart);
      assert.equal(ok(moved).id, chart);
      assert.ok(!("parentDocumentId" in moved.json));
      assert.equal(moved.headers.etag, await etagOf("document", chart));
      assert.deepEqual(await row(chart), {
        ...before[0],
        parent_document_id: null,
        version: String(BigInt(before[0].version) + 1n),
      });
      assert.deepEqual(await row(paper), before[1]);
      assert.deepEqual(await authors(chart), history);
      assert.deepEqual(
        (await auditOf(chart, "document.library.move")).map((r) => [
          r.actor_id,
          r.details.parentDocumentId,
        ]),
        [[bob.actor.id, paper]],
      );
      const listed = ok(await get(alice, `library?folderId=${team}`)).items;
      assert.ok(listed.some((i) => (i.id ?? i.documentId) === chart));
      // Zoe read it through the document's own sharing alone.
      ok(await get(zoe, `documents/${paper}`));
      await refuses(zoe, `documents/${chart}`);
      await refuses(zoe, `documents/${chart}/published`);
      refusedWith(await toLibrary(bob, chart), "not-owned");
      // The document is published as before, and the chart goes its own way.
      await save(bob, paper, `# Paper\n\nAgain.\n\n${placed(chart)}\n`);
      await publish(paper);
      ok(await trash(bob, "document", paper), 204);
      assert.equal((await row(chart)).trashed, false);
      ok(await move(dana, "document", chart, plans));
    },
  );

  await t.test(
    "in Public a chart moved to the library is published; a chart with a Public version stays",
    async () => {
      const page = await create(erin, assets, "Page", "doc", "# Page\n");
      const chart = ok(await make(erin, page, "Page chart", 86), 201);
      assert.equal(chart.publicationId, null);
      assert.equal((await row(chart.id)).publication_id, null);
      const moved = await toLibrary(erin, chart.id);
      assert.equal(
        ok(moved).publicationId,
        (await isPublished(chart.id)).publication_id,
      );
      assert.equal(moved.headers.etag, await etagOf("document", chart.id));
      ok(await get(zoe, `documents/${chart.id}/published`));

      const source = await create(carol, carolHome, "Pair", "doc", "# Pair\n");
      const mine = ok(await make(carol, source, "Pair chart", 87), 201).id;
      await save(carol, source, `# Pair\n\n${placed(mine)}\n`);
      await intoPublic(source);
      refusedWith(await toLibrary(carol, mine), "linked");
      refusedWith(await toLibrary(erin, await linkOf(mine)), "linked");
    },
  );

  // DG-593: charts that read a table, in Public.
  const STAYED_DRAFT = {
    reason: "reads-table",
    message:
      "Saved as a draft. Saving does not publish a chart that has or reads a table yet.",
  };
  /** A table of `who`'s own in `folderId`, or under the chart `parentDocumentId`, with a row. */
  const tableOf = async (who, folderId, title, parentDocumentId = null) => {
    const { id } = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId,
        ownerId: who.actor.id,
        title,
        kind: "table",
        visibility: "shared",
        ...(parentDocumentId ? { parentDocumentId, chartTable: true } : {}),
        revision: {
          sourceBytes: Buffer.from(
            `table: 1\ntitle: ${title}\none: item\ncolumns:\n  - { key: name, label: Name, type: text }\nviews:\n  - { id: all, name: All, kind: grid }\n`,
          ),
          actorId: who.actor.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: fixtureAudit(who),
      }),
    );
    await addsRow(who, id, "Alpha");
    return id;
  };
  const addsRow = async (who, documentId, name) => {
    const { storeId } = await createStore(db, { tenantId, documentId });
    await addRows(db, {
      storeId,
      guard: {
        actorId: who.actor.id,
        epoch: (
          await db.query("SELECT epoch::text FROM policy_state WHERE singleton")
        ).rows[0].epoch,
        credential: {
          kind: "session",
          id: who.actor.sessionId,
          version: who.actor.sessionVersion,
        },
      },
      columns: [{ key: "name", type: "text" }],
      rows: [{ cells: { name } }],
      via: "browser",
    });
  };
  /** The stores that hold rows taken from another table. */
  const rowCopies = async () =>
    (
      await db.query(
        "SELECT count(*)::int AS n FROM table_stores WHERE kind IN ('copy','source','numbers')",
      )
    ).rows[0].n;
  const homeOf = async (who) =>
    (
      await folders.ensurePersonalArea({
        actor: who.actor,
        requestId: randomUUID(),
      })
    ).value.id;
  /** A published document of Erin's in Public with a published chart of its own. */
  const publishedPair = async (title, n) => {
    const page = await create(erin, assets, title, "doc", `# ${title}\n`);
    const chart = ok(await make(erin, page, `${title} chart`, n), 201).id;
    await save(erin, page, `# ${title}\n\n${placed(chart)}\n`);
    await isPublished(page);
    await isPublished(chart);
    return { page, chart };
  };
  /**
   * What a reader opens: the text, the title and the publication of each. The
   * snapshot ids alone are left out: every read draws new ones.
   */
  const readerSees = async (...ids) =>
    Promise.all(
      ids.map(async (id) => {
        const answer = await get(zoe, `documents/${id}/published`);
        ok(answer);
        const body = answer.body.replace(
          /"snapshot:[A-Za-z0-9_-]{32}"/g,
          '"snapshot"',
        );
        assert.notEqual(body, answer.body);
        return [body, (await row(id)).publication_id];
      }),
    );

  // Case 46. Red when `blockingChartChecks` (chart-publish-checks.mjs) no longer answers
  // READS_TABLE: the one line an owned chart's own table data is refused by.
  await t.test(
    "DG-593: a published chart changed to read a table stays a draft, whoever saves it; readers keep the old one",
    async () => {
      const table = await tableOf(erin, await homeOf(erin), "Erin's figures");
      ok(await get(erin, `documents/${table}`));
      notFound(await get(frank, `documents/${table}`));
      for (const [who, title] of [
        [erin, "Saved by Erin"],
        [frank, "Saved by Frank"],
      ]) {
        const { page, chart } = await publishedPair(title, 101),
          before = await readerSees(page, chart),
          copies = await rowCopies();
        const saved = await saveHttp(who, chart, chartReading(table));
        assert.deepEqual(ok(saved, 201).stayedDraft, STAYED_DRAFT, title);
        assert.equal((await row(chart)).head_revision_id, saved.json.id);
        assert.equal(saved.headers.etag, await etagOf("document", chart));
        assert.deepEqual(await readerSees(page, chart), before, title);
        assert.match(before[1][0], /# State 101\b/);
        assert.equal(await rowCopies(), copies);
        assert.equal(refusedPublications(chart), 1);
      }
    },
  );

  // Case 93. Red when publishSavedOwned (review-services.mjs) returns null before its `try` for a
  // save that left the chart's `data` as it was: the answer then says nothing.
  await t.test(
    "DG-593: with only its title changed it is a draft too, and a new row of its table reaches nobody",
    async () => {
      const table = await tableOf(bob, await homeOf(bob), "Bob's figures"),
        { page, chart } = await publishedPair("Retitled", 102),
        before = await readerSees(page, chart),
        text = chartReading(table);
      ok(await saveHttp(erin, chart, text), 201);
      await addsRow(bob, table, "Beta");
      const copies = await rowCopies();
      const retitled = text.replace(/^title: .*$/m, "title: Another title");
      assert.notEqual(retitled, text);
      const saved = ok(await saveHttp(erin, chart, retitled), 201);
      assert.deepEqual(saved.stayedDraft, STAYED_DRAFT);
      assert.equal((await row(chart)).head_revision_id, saved.id);
      assert.deepEqual(await readerSees(page, chart), before);
      assert.equal(await rowCopies(), copies);
    },
  );

  // Case 52. Red when publishHeadIn (review-services.mjs) no longer calls `refuseTables`: the
  // chart that only has a table is then published.
  await t.test(
    "DG-593: moved to the library in Public, a chart with or reading a table stays a draft",
    async () => {
      const page = await create(erin, assets, "Two tables", "doc", "# Two\n"),
        theirs = await tableOf(bob, await homeOf(bob), "Bob's other figures");
      const has = ok(await make(erin, page, "Has a table", 103), 201).id,
        reads = ok(await make(erin, page, "Reads a table", 104), 201).id;
      const its = await tableOf(erin, assets, "Its figures", has);
      // A chart in an unpublished place of its document: no publication is tried, so the
      // answer says nothing yet.
      const saved = ok(await saveHttp(erin, reads, chartReading(theirs)), 201);
      assert.ok(!("stayedDraft" in saved));
      for (const chart of [has, reads]) {
        const moved = await toLibrary(erin, chart);
        assert.deepEqual(ok(moved).stayedDraft, STAYED_DRAFT);
        assert.equal(moved.json.publicationId, null);
        assert.equal(moved.headers.etag, await etagOf("document", chart));
        const now = await row(chart);
        assert.equal(now.parent_document_id, null);
        assert.equal(now.publication_id, null);
        notFound(await get(zoe, `documents/${chart}/published`));
        notFound(await get(zoe, `documents/${chart}`));
      }
      assert.equal((await row(its)).parent_document_id, has);
    },
  );

  // Case 40. Red when `deliverOwned` (review-services.mjs) asks for the copy of the chart's head
  // instead of the revision it publishes: the first board is then refused, and so is the second.
  await t.test(
    "DG-593: a chart saved while its board's approval waits for it goes as it was sent, with the rows of that version",
    async () => {
      const copies = chartCopies({
        store,
        db,
        administratorEvidence,
        directory,
      });
      for (const [title, sentReads] of [
        ["Board, a table later", false],
        ["Board, a table first", true],
      ]) {
        const figures = await copies.createFigures(
          carol,
          await homeOf(carol),
          `${title} figures`,
          [["Alpha", 1]],
        );
        const board = await create(bob, team, title, "whiteboard", boardText());
        await publish(board);
        const copy = await copyOf(carol, board);
        const mine = await own(carol, copy, `${title} chart`);
        const reads = figuresChart(figures, `${title} chart`);
        if (sentReads) await copies.writeChart(carol, mine, reads);
        await save(carol, copy, boardText(mine));
        const sent = await textOf((await row(mine)).head_revision_id);
        const proposal = await proposeCopy(carol, copy, board);
        if (sentReads) await copies.takeFigures(carol, proposal, mine, figures);

        await copies.savedMeanwhile(
          carol,
          mine,
          sentReads ? chartText(112) : reads,
          () => approve(proposal),
        );
        assert.notEqual(await textOf((await row(mine)).head_revision_id), sent);
        const added = await linkOf(mine);
        assert.equal(await publishedText(added), sent);
        assert.equal(await publishedText(board), boardText(added));
        assert.deepEqual(
          await copies.figuresIn(added, figures),
          sentReads ? [["Alpha", 1]] : null,
        );
      }
    },
  );

  await t.test(
    "a copy's suggestion waits when the original's chart went to the library and both changed",
    async () => {
      const base = await create(bob, team, "Base", "doc", "# Base\n");
      await publish(base);
      const copy = await copyOf(carol, base);
      const mine = ok(await make(carol, copy, "Base chart", 88), 201).id;
      await save(carol, copy, `# Base\n\n${placed(mine)}\n`);
      await approve(await proposeCopy(carol, copy, base));
      const added = await linkOf(mine);
      ok(await toLibrary(bob, added));
      // Text alone: the library chart is named as it is.
      await saveCopy(carol, copy, base, `# Base\n\nText.\n\n${placed(mine)}\n`);
      await approve(await proposeCopy(carol, copy, base));
      assert.equal(
        plain(await publishedText(base)),
        `# Base\n\nText.\n\n${placed(added)}\n`,
      );
      assert.deepEqual(await chartsOf(base), []);
      const before = await row(added);
      await save(carol, mine, chartText(89));
      await saveCopy(carol, copy, base, `# Base\n\nBoth.\n\n${placed(mine)}\n`);
      await assert.rejects(
        proposeCopy(carol, copy, base).then((p) => approve(p)),
        (e) => e.code === "owned-chart-refused" && e.refusal === "moved-since",
      );
      assert.deepEqual(await row(added), before);
    },
  );

  await t.test(
    "a reader of a whiteboard is shown its chart as published, an editor as saved",
    async () => {
      const board = await create(
        bob,
        team,
        "Team board",
        "whiteboard",
        boardText(),
      );
      const chart = ok(await make(bob, board, "Board chart", 90), 201).id;
      await save(bob, board, boardText(chart));
      await publish(board);
      const { published_revision_id: published } = await row(chart);
      const saved = await save(bob, chart, chartText(91));
      for (const [who, revisionId] of [
        [alice, published],
        [bob, saved],
      ]) {
        const answer = await get(who, `documents/${board}/placements`);
        ok(answer);
        const shown = answer.json.placements.find((x) => x.id === "p-chart");
        assert.equal(shown?.access, "ok", answer.body);
        assert.equal(shown.resolvedRevisionId, revisionId);
      }
      await refuses(alice, `documents/${chart}/revisions/${saved}`);
    },
  );

  /** One MCP tool call as `who`: the answer, and whether it is an error. */
  const tool = async (who, toolName, args) => {
    const text = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    });
    const response = await call(port, MCP_PATH, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${who.apiKey}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(text),
      },
      body: text,
    });
    const { isError, content: parts } = ok(response).result ?? {};
    assert.ok(parts, response.body);
    return { failed: isError === true, value: JSON.parse(parts[0].text) };
  };
  const toolOk = async (who, toolName, args) => {
    const { failed, value } = await tool(who, toolName, args);
    assert.equal(failed, false, JSON.stringify(value));
    return value;
  };
  const toolRefused = async (who, toolName, args, code) => {
    const { failed, value } = await tool(who, toolName, args);
    assert.equal(failed, true, JSON.stringify(value));
    assert.equal(value.code, code, JSON.stringify(value));
    return value;
  };

  await t.test(
    "over MCP a chart is made in a document, copied into one and moved to the library",
    async () => {
      const memo = await create(bob, team, "Memo", "doc", "# Memo\n");
      const made = await toolOk(bob, "chart", {
        verb: "create",
        parentDocumentId: memo,
        title: "Memo chart",
        text: chartText(92),
      });
      const chart = made.document.id;
      assert.equal((await row(chart)).parent_document_id, memo);
      const copied = await toolOk(bob, "chart", {
        verb: "local-copy",
        documentId: chart,
        parentDocumentId: memo,
      });
      assert.notEqual(copied.document.id, chart);
      assert.equal((await row(copied.document.id)).parent_document_id, memo);
      const kinds = await db.query(
        "SELECT revision_kind FROM revisions WHERE document_id=ANY($1::uuid[])",
        [[chart, copied.document.id]],
      );
      assert.deepEqual(
        kinds.rows.map((r) => r.revision_kind),
        ["mcp", "mcp"],
      );
      // Alice reads the folder's publications; she may not change the document.
      await toolRefused(
        alice,
        "chart",
        { verb: "create", parentDocumentId: memo, title: "No" },
        "not-found",
      );

      const etag = await etagOf("document", chart);
      const kept = await toolRefused(
        bob,
        "diagram_trash",
        { documentId: chart, etag },
        "conflict",
      );
      assert.match(kept.error, /Memo.*Move it to the library first/);
      const moved = await toolOk(bob, "chart", {
        verb: "move-to-library",
        documentId: chart,
        etag,
      });
      assert.equal((await row(chart)).parent_document_id, null);
      await toolOk(bob, "diagram_trash", {
        documentId: chart,
        etag: moved.etag,
      });
      assert.equal((await row(chart)).trashed, true);
    },
  );

  await t.test(
    "over MCP a reader's change of a Public document's chart says to copy the document",
    async () => {
      const page = await create(erin, assets, "Guide", "doc", "# Guide\n");
      const chart = ok(await make(erin, page, "Guide chart", 93), 201).id;
      await save(erin, page, `# Guide\n\n${placed(chart)}\n`);
      const before = await isPublished(chart);
      const write = (etag) => ({
        verb: "write",
        documentId: chart,
        etag,
        expectedRevisionId: before.head_revision_id,
        text: chartText(94),
      });
      const asAuthor = await etagOf("document", chart);
      // A reader names the publication; the document's own etag is not theirs.
      await toolRefused(zoe, "chart", write(asAuthor), "precondition-failed");
      for (const [who, etag] of [
        [zoe, `"${before.publication_id}"`],
        [erin, asAuthor],
      ]) {
        const refused = await toolRefused(
          who,
          "chart",
          write(etag),
          "conflict",
        );
        assert.equal(refused.reason, "public-live-edit-required");
        assert.match(refused.hint, /verb local-copy/);
      }
      assert.deepEqual(await row(chart), before);
    },
  );

  await t.test(
    "DG-542 C2/C3: a whiteboard's own copy clones the board's charts, and no chart its copier may not read",
    async () => {
      const SECRET = "Umbrafinch ledger";
      const closed = await folder("Closed");
      const hidden = await create(dana, closed, SECRET, "chart", chartText(70));
      const board = await create(
        bob,
        team,
        "Copy board",
        "whiteboard",
        boardText(),
      );
      const chart = ok(await make(bob, board, "Board chart", 71), 201).id;
      const text = boardText(chart).replace(
        "\nareas:\n",
        () =>
          `\n  - { id: p-hidden, type: placement, asset: ${hidden}, resolution: live, box: { x: 400, y: 600, w: 300, h: 200 } }\nareas:\n`,
      );
      // Dana reads both charts; Carol, who copies, reads only the board's own.
      const head = await save(dana, board, text);
      const before = { board: await row(board), chart: await row(chart) };
      const copyOf = (who, body = {}) =>
        http(who, "POST", `/api/v1/documents/${board}/copy`, { body });
      const made = await copyOf(carol);
      assert.equal(made.status, 201, made.body);
      assert.doesNotMatch(made.body, new RegExp(SECRET));
      const copy = made.json.id;
      assert.equal(made.json.title, "Copy board (copy)");
      const copied = await row(copy);
      assert.equal(copied.visibility, "private");
      assert.equal(copied.owner_id, carol.actor.id);
      assert.equal(copied.parent_document_id, null);
      // One clone: the board's own chart, under a new ID, as saved, in the copy.
      const clones = await chartsOf(copy);
      assert.equal(clones.length, 1);
      const [clone] = clones;
      assert.notEqual(clone, chart);
      const cloned = await row(clone);
      assert.equal(cloned.kind, "chart");
      assert.equal(cloned.folder_id, copied.folder_id);
      assert.equal(cloned.visibility, "private");
      assert.equal(cloned.owner_id, carol.actor.id);
      assert.equal(
        await textOf(cloned.head_revision_id),
        await textOf(before.chart.head_revision_id),
      );
      // The copy's text names the clone in place of the board's chart, and the hidden chart as
      // it was, and nothing else differs.
      assert.equal(
        await textOf(copied.head_revision_id),
        (await textOf(head)).replace(chart, clone),
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*)::int AS n FROM documents WHERE title=$1",
            [SECRET],
          )
        ).rows[0].n,
        1,
      );
      // The copy shows its own chart and keeps the hidden one hidden from Carol.
      const placements = ok(await get(carol, `documents/${copy}/placements`));
      const shown = Object.fromEntries(
        placements.placements.map((x) => [x.id, x]),
      );
      assert.equal(shown["p-chart"].access, "ok");
      assert.equal(
        shown["p-chart"].resolvedRevisionId,
        cloned.head_revision_id,
      );
      assert.equal(shown["p-hidden"].access, "restricted");
      assert.doesNotMatch(JSON.stringify(placements), new RegExp(SECRET));
      // The board and its chart are as they were.
      assert.deepEqual(await row(board), before.board);
      assert.deepEqual(await row(chart), before.chart);
      assert.deepEqual(await chartsOf(board), [chart]);
      // Dana, who reads the hidden chart too, still gets only the board's own one cloned.
      const hers = ok(await copyOf(dana), 201).id;
      assert.equal((await chartsOf(hers)).length, 1);
      // Over MCP the same.
      const viaTool = await toolOk(carol, "whiteboard", {
        verb: "copy",
        documentId: board,
        title: "Mine",
      });
      assert.equal(viaTool.verb, "copy");
      assert.equal(viaTool.document.title, "Mine");
      assert.equal((await chartsOf(viaTool.document.id)).length, 1);
      assert.doesNotMatch(JSON.stringify(viaTool), new RegExp(SECRET));
      // Zoe reads nothing of the board: the answer of an unknown board.
      const refused = await copyOf(zoe);
      assert.equal(refused.status, 404, refused.body);
      await toolRefused(
        zoe,
        "whiteboard",
        { verb: "copy", documentId: board },
        "not-found",
      );
    },
  );

  await t.test(
    "DG-557: a document made from a template has its own copies of the charts, once per key, and a refused one stores nothing",
    async () => {
      const templates = publicArea.children["public-templates"].id;
      const template = await create(
        erin,
        templates,
        "Report",
        "doc",
        "# {{title}}\n",
      );
      const charts = [
        await own(erin, template, "Report, first"),
        await own(erin, template, "Report, second"),
      ];
      const text = `# {{title}}\n\n${charts.map(placed).join("\n\n")}\n`;
      await save(erin, template, text);
      const published = await isPublished(template);
      const before = {
        template: published,
        charts: [await isPublished(charts[0]), await isPublished(charts[1])],
      };
      const stored = async () =>
        (
          await db.query(
            `SELECT (SELECT count(*)::int FROM documents) AS documents,
               (SELECT count(*)::int FROM revisions) AS revisions,
               (SELECT count(*)::int FROM revision_dependencies) AS pins,
               (SELECT count(*)::int FROM audit) AS audit`,
          )
        ).rows[0];
      const make = (who, input, idempotencyKey) =>
        content.createFromTemplate({
          actor: who.actor,
          templateDocumentId: template,
          input: { folderId: team, title: "Third quarter", ...input },
          requestId: randomUUID(),
          ...(idempotencyKey ? { idempotencyKey } : {}),
        });

      // Bob reads the template as everyone signed in does, and owns the result.
      const key = randomUUID();
      const { value } = await make(
        bob,
        { publicationId: published.publication_id },
        key,
      );
      assert.equal(value.templatePublicationId, published.publication_id);
      const made = await row(value.id);
      assert.equal(made.folder_id, team);
      assert.equal(made.owner_id, bob.actor.id);
      assert.equal(made.parent_document_id, null);
      const copies = await chartsOf(value.id);
      assert.equal(copies.length, 2);
      const written = await textOf(made.head_revision_id);
      assert.match(written, /^# Third quarter\b/);
      for (const chart of charts) assert.ok(!written.includes(chart));
      for (const copy of copies) {
        assert.ok(written.includes(placed(copy)));
        const at = await row(copy);
        assert.equal(at.kind, "chart");
        assert.equal(at.folder_id, team);
        assert.equal(at.owner_id, bob.actor.id);
        assert.equal(at.publication_id, null);
        assert.equal(await textOf(at.head_revision_id), chartText(12));
      }
      // The document is pinned to its own charts' first versions.
      assert.deepEqual(
        (await pinsOf(made.head_revision_id)).sort(),
        (
          await Promise.all(
            copies.map(async (copy) => (await row(copy)).head_revision_id),
          )
        ).sort(),
      );
      const [record] = await auditOf(value.id, "document.create");
      assert.equal(record.actor_id, bob.actor.id);

      // The same key again, one after the other and at once: the same document.
      const settled = await stored();
      for (const again of [
        await make(bob, { publicationId: published.publication_id }, key),
        ...(await Promise.all(
          [1, 2].map(() =>
            make(bob, { publicationId: published.publication_id }, key),
          ),
        )),
      ])
        assert.equal(again.value.id, value.id);
      assert.deepEqual(await stored(), settled);
      const once = randomUUID();
      const both = await Promise.all([1, 2].map(() => make(bob, {}, once)));
      assert.equal(both[0].value.id, both[1].value.id);
      assert.equal((await chartsOf(both[0].value.id)).length, 2);
      assert.equal((await stored()).documents, settled.documents + 3);

      // Over HTTP and MCP the same.
      const overHttp = ok(
        await http(bob, "POST", `/api/v1/documents/${template}/new-document`, {
          body: { folderId: team, title: "Over HTTP" },
        }),
        201,
      );
      assert.equal((await chartsOf(overHttp.id)).length, 2);
      const viaTool = await toolOk(bob, "document_create", {
        folderId: team,
        title: "Over MCP",
        from: { kind: "template", templateDocumentId: template },
      });
      assert.equal((await chartsOf(viaTool.document.id)).length, 2);

      // Refused: a version that is no longer the current one, a folder its
      // caller only reads, and a document that is no template. None stores a row.
      const quiet = await stored();
      await assert.rejects(make(bob, { publicationId: randomUUID() }), {
        code: "precondition-failed",
      });
      await assert.rejects(make(alice, {}), (error) =>
        ["forbidden", "not-found"].includes(error.code),
      );
      await assert.rejects(
        content.createFromTemplate({
          actor: bob.actor,
          templateDocumentId: value.id,
          input: { folderId: team, title: "No template" },
          requestId: randomUUID(),
        }),
        { refusal: "template-kind" },
      );
      assert.deepEqual(await stored(), quiet);
      // A table of the template, linked in its published text: live, then in the
      // Trash, from where a restore brings it back.
      const table = randomUUID();
      await save(erin, template, `${text}\n[The figures](/d/${table})\n`);
      const parent = await isPublished(template);
      await store.transaction((tx) =>
        tx.documents.createWithRevision({
          id: table,
          folderId: parent.folder_id,
          ownerId: parent.owner_id,
          title: "Figures",
          kind: "table",
          visibility: parent.visibility,
          parentDocumentId: template,
          revision: {
            sourceBytes: Buffer.from(
              "table: 1\ntitle: Figures\none: item\ncolumns:\n  - { key: name, label: Name, type: text }\nviews:\n  - { id: all, name: All, kind: grid }\n",
            ),
            actorId: erin.actor.id,
            valid: true,
            schemaVersion: "1",
            rendererVersion: CONTENT_RENDERER,
          },
          audit: fixtureAudit(erin),
        }),
      );
      const tablesOf = (read) =>
        store.read(async (tx) => tx.documents[read](template));
      const refusesTable = async () => {
        const linked = await stored();
        await assert.rejects(make(bob, {}), { refusal: "template-own-table" });
        assert.deepEqual(await stored(), linked);
      };
      assert.deepEqual(await tablesOf("ownedTableIds"), [table]);
      await refusesTable();
      ok(await trash(erin, "document", table), 204);
      assert.deepEqual(await tablesOf("ownedTables"), []);
      assert.deepEqual(await tablesOf("ownedTableIds"), [table]);
      await refusesTable();
      await save(erin, template, text);
      before.template = await isPublished(template);
      const calm = await stored();
      // A failure in the middle of the charts takes everything back.
      await db.query(
        `CREATE FUNCTION dg557_refuse() RETURNS trigger LANGUAGE plpgsql AS
          $$BEGIN
            IF NEW.title='Report, second' AND NEW.folder_id='${team}' THEN RAISE EXCEPTION 'dg557'; END IF;
            RETURN NEW;
          END$$`,
      );
      await db.query(
        "CREATE TRIGGER dg557_refuse BEFORE INSERT ON documents FOR EACH ROW EXECUTE FUNCTION dg557_refuse()",
      );
      try {
        await assert.rejects(make(bob, {}));
      } finally {
        await db.query("DROP TRIGGER dg557_refuse ON documents");
        await db.query("DROP FUNCTION dg557_refuse()");
      }
      assert.deepEqual(await stored(), calm);

      // The template and its charts are as they were.
      assert.deepEqual(await row(template), before.template);
      for (const [at, chart] of charts.entries())
        assert.deepEqual(await row(chart), before.charts[at]);
    },
  );

  await t.test("the purge removes the charts with the document", async () => {
    await fixture("UPDATE subjects SET atlas_administrator=true WHERE id=$1", [
      erin.actor.id,
    ]);
    const gone = await create(bob, team, "Gone", "doc", "# Gone\n");
    const chart = await own(bob, gone, "Gone chart");
    ok(await trash(bob, "document", gone), 204);
    await fixture(
      "UPDATE documents SET deleted_at='2024-01-01 00:00:00+00' WHERE id=ANY($1::uuid[])",
      [[gone, chart]],
    );
    const purge = (options) =>
      runTrashPurge({
        client: db,
        actorId: erin.actor.id,
        purgeAfterDays: 30,
        now: "2024-03-01 00:00:00+00",
        ...options,
      });
    const plan = await purge();
    assert.deepEqual(
      plan.entries.map((e) => [e.id, e.result]),
      [[gone, "purge"]],
    );
    const done = await purge({ apply: true, expectPlan: plan.planDigest });
    assert.deepEqual(
      done.entries.map((e) => [e.id, e.result]),
      [[gone, "purged"]],
    );
    assert.equal(await row(gone), undefined);
    assert.equal(await row(chart), undefined);
    assert.deepEqual(await authors(chart), []);
  });
});

test("DG-574 on PostgreSQL: a story's own chart is published with the story", async (t) => {
  const w = await templateWorld(t);
  const { owner, author, brand } = w;
  const reader = await w.employee("Reader");
  await w.grant(brand, reader, "reader");
  const template = await w.createTemplate(
    author,
    "Story design",
    w.manifest("1.0.0"),
  );
  assert.equal((await w.publish(template.id)).status, 201);
  const story = await w.presentation(
    author,
    brand.id,
    "Pitch",
    w.deck("Pitch"),
  );
  const parent = await w.record(story.id);
  const chart = await w.store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: brand.id,
      ownerId: parent.ownerId,
      title: "Pitch chart",
      kind: "chart",
      visibility: "shared",
      parentDocumentId: story.id,
      revision: {
        sourceBytes: Buffer.from(chartText(51)),
        actorId: author.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
      },
      audit: {
        actorId: author.actor.id,
        action: "fixture",
        requestId: randomUUID(),
      },
    }),
  );
  const text =
    w.deck("Pitch") +
    `\n--- {#s-chart layout=title-content}\n# The chart\n\n${placed(chart.id)}\n`;
  await w.save(author, story.id, text);
  const proposed = await w.propose(author, story.id);
  const head = (await w.record(chart.id)).headRevisionId;
  await w.save(author, chart.id, chartText(52));
  const approved = await w.approve(owner, proposed);
  assert.equal(approved.status, 201, approved.body);
  const { rows } = await w.db.query(
    "SELECT p.revision_id FROM documents d JOIN publications p ON p.id=d.publication_id WHERE d.id=$1",
    [chart.id],
  );
  assert.deepEqual(rows, [{ revision_id: head }]);
  const read = await w.get(reader, `/api/v1/documents/${chart.id}/published`);
  assert.equal(read.status, 200, read.body);
  assert.match(read.body, /# State 51\b/);

  // A chart of a private copy comes back with the copy's change.
  const { publicationId } = await w.record(story.id);
  const copied = await w.post(author, "/api/v1/copies", {
    sourcePublicationId: publicationId,
  });
  assert.equal(copied.status, 201, copied.body);
  const copy = await w.record(copied.json.documentId);
  const mine = await w.store.transaction((tx) =>
    tx.documents.createWithRevision({
      folderId: copy.folderId,
      ownerId: copy.ownerId,
      title: "Pitch chart, changed",
      kind: "chart",
      visibility: "private",
      parentDocumentId: copy.id,
      revision: {
        sourceBytes: Buffer.from(chartText(53)),
        actorId: author.actor.id,
        valid: true,
        schemaVersion: "1",
        rendererVersion: CONTENT_RENDERER,
      },
      audit: {
        actorId: author.actor.id,
        action: "fixture",
        requestId: randomUUID(),
      },
    }),
  );
  await w.content.save({
    actor: author.actor,
    documentId: copy.id,
    input: {
      expectedRevisionId: copy.headRevisionId,
      yaml: text.replace(chart.id, mine.id),
      schemaVersion: "1",
      summary: "My chart",
    },
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: copy.id,
      version: copy.version,
    }),
    requestId: randomUUID(),
  });
  const back = await w.review.submit({
    actor: author.actor,
    input: {
      targetDocumentId: story.id,
      submittedDocumentId: copy.id,
      submittedRevisionId: (await w.record(copy.id)).headRevisionId,
      expectedPublicationId: publicationId,
      summary: "From my copy.",
    },
    requestId: randomUUID(),
  });
  const merged = await w.approve(owner, back);
  assert.equal(merged.status, 201, merged.body);
  const added = (await w.record(mine.id)).publishedAs;
  const shown = await w.get(reader, `/api/v1/documents/${story.id}/published`);
  assert.equal(shown.status, 200, shown.body);
  assert.equal(shown.json.snapshot.root.yaml, text.replace(chart.id, added));
  const changed = await w.get(reader, `/api/v1/documents/${added}/published`);
  assert.equal(changed.status, 200, changed.body);
  assert.match(changed.body, /# State 53\b/);
});
