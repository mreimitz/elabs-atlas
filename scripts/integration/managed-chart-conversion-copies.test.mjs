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
import { createBackupExportServices } from "../../server/managed/backup-export-services.mjs";
import { createBackupStore } from "../../server/managed/backup-store.mjs";
import { createBlockServices } from "../../server/managed/block-services.mjs";
import {
  CONVERSION_SUMMARY,
  createChartConversionServices,
} from "../../server/managed/chart-conversion-services.mjs";
import { placeholderChartId } from "../../server/managed/chart-conversion.mjs";
import { PLACEHOLDER_MESSAGE } from "../../server/managed/chart-history.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import {
  createStatsServices,
  utcDay,
} from "../../server/managed/stats-rollup.mjs";
import { createViewServices } from "../../server/managed/view-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { IdentityError } from "../../server/managed/identity-errors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { runConvertCharts } from "../convert-charts-managed.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { configInput, tenantId } from "../tests/helpers/identity-harness.mjs";
import { unsafeThenAuthenticate } from "../tests/helpers/unsafe-identity.mjs";

/**
 * DG-557 on PostgreSQL, through the real composition: the conversion of the
 * charts documents hold in their own text, with private copies and Public.
 *
 * - A private copy and its original are converted in either order; the copy's
 *   chart is linked to the original's, also when the copy changed it, moved
 *   it, or the original lay in the Trash meanwhile. An approved copy changes
 *   the original's charts and never doubles one.
 * - The conversion publishes nothing, notifies nobody, and is nobody's work:
 *   history names it, Recents, Home and the statistics pass over it.
 * - Running it again changes nothing; old text that comes back finds the
 *   chart it became; a busy or trashed document is left alone.
 * - An earlier version is read, compared and shown as published with its charts
 *   converted, and restored as a converted head; what is stored stays.
 * - A comment on a chart stays on it: on the new chart in the draft, on the old
 *   text for readers until the next publication.
 * - The operator command over all documents, as the app's own role: the preview
 *   cannot write, a stopped run is started again, a second run changes nothing.
 * - The content backup holds the records and the versions they name; a chart
 *   without its record never loses a draft.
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
/** An old chart as a document's text holds it. */
const old = (title, ...rows) =>
  [`:::chart{type=bar title="${title}"}`, "Quarter,Value", ...rows, ":::"].join(
    "\n",
  );
const doc = (title, ...parts) => `# ${title}\n\n${parts.join("\n\n")}\n`;
async function serve(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-chart-copies-db-"));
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

test("DG-557 on PostgreSQL: converted charts of documents, copies and Public", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_chart_copies_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-chart-copies-"));
  const roles = []; // created here, in the order they may be dropped
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    for (const role of roles) await admin.query(`DROP ROLE ${role}`);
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
    return { actor, token, csrf };
  }
  // Dana owns the folder, Bob and Carol write in it, Alice only reads. Erin is an
  // administrator.
  const dana = await employee("Dana"),
    bob = await employee("Bob"),
    alice = await employee("Alice"),
    carol = await employee("Carol"),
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
  const compatibility = {
    contentCompatibility: createContentCompatibility({ loadEngine }),
    catalogCompatibility: createCatalogCompatibility({ loadEngine }),
  };
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const logged = [];
  let content = null,
    review = null,
    reads = null;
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
      createReadServices: (config) =>
        (reads = createManagedReadServices(config)),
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
           d.deleted_at IS NOT NULL AS trashed,d.published_as,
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
  const approve = async (proposal, who = dana) =>
    review.approve({
      actor: who.actor,
      proposalId: proposal.id,
      input: {
        expectedPublicationId: proposal.expectedPublicationId,
        submittedRevisionId: proposal.submittedRevisionId,
        comment: "Approved.",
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
  const trash = async (who, kind, id) =>
    http(who, "DELETE", `/api/v1/${kind}s/${id}`, {
      ifMatch: await etagOf(kind, id),
    });
  const restore = async (who, kind, id) =>
    http(who, "POST", `/api/v1/${kind}s/${id}/restore-deleted`, {
      ifMatch: await etagOf(kind, id),
      body: {},
    });
  const members = [
    [bob, "contributor"],
    [carol, "contributor"],
    [alice, "reader"],
  ];
  const team = await folder("Team", null, members);
  const conversion = createChartConversionServices({ store });
  const convert = (id) => conversion.convertDocument(id);
  const converted = async (id) => {
    const result = await convert(id);
    assert.equal(result.status, "converted", JSON.stringify(result.reason));
    assert.equal((await row(id)).head_revision_id, result.revisionId);
    return result;
  };
  /** The charts that belong to document `id`, by title. */
  const chartsOf = async (id) =>
    Object.fromEntries(
      (
        await db.query(
          `SELECT d.id,d.title,d.published_as,d.publication_id,d.head_revision_id,d.visibility,d.owner_id,d.folder_id,
             m.changed_from_publication AS changed
            FROM documents d LEFT JOIN chart_conversions m ON m.chart_id=d.id
           WHERE d.parent_document_id=$1 ORDER BY d.title`,
          [id],
        )
      ).rows.map((r) => [r.title, r]),
    );
  const textOf = async (revisionId) =>
    Buffer.from((await revision(revisionId)).sourceBytes).toString("utf8");
  const headText = async (id) => textOf((await row(id)).head_revision_id);
  const publishedText = async (id) =>
    textOf((await row(id)).published_revision_id);
  /** The documents text `text` places as charts, in its order. */
  const placedIn = (text) =>
    [...text.matchAll(/::chart-asset\{[^}]*ref="?ws\/([0-9a-f-]{36})/g)].map(
      (match) => match[1],
    );
  const copyOf = async (who, id) =>
    ok(
      await http(who, "POST", "/api/v1/copies", {
        body: { sourcePublicationId: (await row(id)).publication_id },
      }),
      201,
    ).documentId;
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
  const baseOf = async (id) =>
    (await revision((await row(id)).head_revision_id)).reviewBasePublicationId;
  const counts = async (...tables) =>
    Object.fromEntries(
      await Promise.all(
        tables.map(async (table) => [
          table,
          (
            await store.read((tx) =>
              tx.query(`SELECT count(*)::int AS n FROM ${table}`),
            )
          ).rows[0].n,
        ]),
      ),
    );
  const revenue = old("Revenue", "Q1,111", "Q2,112"),
    costs = old("Costs", "Q1,211", "Q2,212"),
    costsChanged = old("Costs", "Q1,911", "Q2,212");

  for (const order of ["copy first", "original first"])
    await t.test(
      `a private copy and its original share their charts, ${order}`,
      async () => {
        const guide = await create(
          bob,
          team,
          `Guide, ${order}`,
          "doc",
          doc("Guide", revenue, costs),
        );
        const published = await publish(guide);
        const copy = await copyOf(carol, guide);
        // Carol changed one chart in her copy, and moved it to the top.
        await save(carol, copy, doc("Guide", costsChanged, revenue), published);
        const before = await counts("publications", "proposals");
        for (const id of order === "copy first" ? [copy, guide] : [guide, copy])
          await converted(id);
        assert.deepEqual(await counts("publications", "proposals"), before);

        const originals = await chartsOf(guide),
          own = await chartsOf(copy);
        assert.deepEqual(Object.keys(originals), ["Costs", "Revenue"]);
        assert.deepEqual(Object.keys(own), ["Costs", "Revenue"]);
        for (const title of ["Costs", "Revenue"]) {
          assert.equal(own[title].published_as, originals[title].id, title);
          assert.equal(own[title].visibility, "private");
          assert.equal(own[title].owner_id, carol.actor.id);
          assert.equal(originals[title].published_as, null);
          assert.equal(originals[title].publication_id, null);
          assert.equal(originals[title].changed, false);
          assert.equal(own[title].changed, title === "Costs", title);
        }
        assert.deepEqual(placedIn(await headText(guide)), [
          originals.Revenue.id,
          originals.Costs.id,
        ]);
        assert.deepEqual(placedIn(await headText(copy)), [
          own.Costs.id,
          own.Revenue.id,
        ]);
        // Readers still see the published version, as it was.
        assert.match(await publishedText(guide), /:::chart\{type=bar/);
        // Nobody but Carol reads the copy's charts.
        for (const who of [alice, bob])
          assert.equal(
            (await get(who, `documents/${own.Costs.id}`)).status,
            404,
          );

        // The copy goes back: the original's two charts, none of them twice.
        assert.equal(await baseOf(copy), published);
        await approve(await proposeCopy(carol, copy, guide));
        const after = await chartsOf(guide);
        assert.deepEqual(
          Object.values(after).map((c) => c.id),
          Object.values(originals).map((c) => c.id),
        );
        assert.deepEqual(placedIn(await publishedText(guide)), [
          originals.Costs.id,
          originals.Revenue.id,
        ]);
        assert.match(await publishedText(originals.Costs.id), /\b911\b/);
        assert.equal(
          (await row(originals.Revenue.id)).published_revision_id,
          originals.Revenue.head_revision_id,
        );
        const read = await get(
          alice,
          `documents/${originals.Costs.id}/published`,
        );
        ok(read);
        assert.match(read.body, /\b911\b/);

        // A later change of the same chart in the copy changes that one again.
        const current = await row(own.Costs.id);
        await save(
          carol,
          own.Costs.id,
          (await textOf(current.head_revision_id)).replace("911", "912"),
        );
        await save(
          carol,
          copy,
          (await headText(copy)).replace("# Guide", "# Guide again"),
          (await row(guide)).publication_id,
        );
        await approve(await proposeCopy(carol, copy, guide));
        assert.equal(Object.keys(await chartsOf(guide)).length, 2);
        assert.match(await publishedText(originals.Costs.id), /\b912\b/);
      },
    );

  await t.test(
    "a copy's chart edited and moved before its original is converted is still the original's chart",
    async () => {
      const plan = await create(
        bob,
        team,
        "Plan",
        "doc",
        doc("Plan", revenue, costs),
      );
      const published = await publish(plan);
      const copy = await copyOf(carol, plan);
      await converted(copy);
      const own = await chartsOf(copy);
      for (const chart of Object.values(own)) {
        assert.equal(chart.published_as, null);
        assert.equal(chart.changed, false);
      }
      await save(
        carol,
        own.Revenue.id,
        (await textOf(own.Revenue.head_revision_id)).replace("111", "555"),
      );
      const placements = (await headText(copy)).match(/^::chart-asset.*$/gm);
      assert.equal(placements.length, 2);
      await save(
        carol,
        copy,
        doc("Plan", "Moved.", placements[1], placements[0]),
        published,
      );
      await converted(plan);
      const originals = await chartsOf(plan),
        linked = await chartsOf(copy);
      for (const title of ["Costs", "Revenue"])
        assert.equal(linked[title].published_as, originals[title].id);
      await approve(await proposeCopy(carol, copy, plan));
      assert.equal(Object.keys(await chartsOf(plan)).length, 2);
      assert.deepEqual(placedIn(await publishedText(plan)), [
        originals.Costs.id,
        originals.Revenue.id,
      ]);
      assert.match(await publishedText(originals.Revenue.id), /\b555\b/);
      assert.match(await publishedText(originals.Costs.id), /\b211\b/);
    },
  );

  await t.test(
    "a chart the original changed since stays as the original has it when the copy did not change it",
    async () => {
      const notes = await create(
        bob,
        team,
        "Notes",
        "doc",
        doc("Notes", revenue, costs),
      );
      await publish(notes);
      const copy = await copyOf(carol, notes);
      await converted(notes);
      const originals = await chartsOf(notes);
      await save(
        bob,
        originals.Revenue.id,
        (await textOf(originals.Revenue.head_revision_id)).replace(
          "111",
          "777",
        ),
      );
      await save(
        bob,
        notes,
        (await headText(notes)).replace("# Notes", "# Notes of Bob"),
      );
      const current = await publish(notes);
      assert.match(await publishedText(originals.Revenue.id), /\b777\b/);
      await converted(copy);
      const own = await chartsOf(copy);
      assert.equal(own.Revenue.published_as, originals.Revenue.id);
      await save(
        carol,
        copy,
        (await headText(copy)).replace("# Notes", "# Notes of Carol"),
        current,
      );
      await approve(await proposeCopy(carol, copy, notes));
      assert.match(await publishedText(notes), /# Notes of Carol/);
      assert.match(await publishedText(originals.Revenue.id), /\b777\b/);
      assert.equal(Object.keys(await chartsOf(notes)).length, 2);
    },
  );

  await t.test(
    "a copy converts while its original lies in the Trash, and finds its charts after the restore",
    async () => {
      const lost = await create(bob, team, "Lost", "doc", doc("Lost", revenue));
      await publish(lost);
      const copy = await copyOf(carol, lost);
      ok(await trash(dana, "document", lost), 204);
      assert.deepEqual(
        [(await convert(lost)).status, (await convert(lost)).reason],
        ["skipped", "trash"],
      );
      await converted(copy);
      const own = await chartsOf(copy);
      assert.equal(own.Revenue.published_as, null);
      ok(await restore(dana, "document", lost));
      await converted(lost);
      assert.equal(
        (await chartsOf(copy)).Revenue.published_as,
        (await chartsOf(lost)).Revenue.id,
      );
    },
  );

  await t.test(
    "while another run holds the conversion lock, a conversion answers busy and writes nothing",
    async () => {
      const held = await create(bob, team, "Held", "doc", doc("Held", revenue));
      const before = (await row(held)).head_revision_id;
      const other = new pg.Client({ connectionString: url.href });
      await other.connect();
      try {
        await other.query("BEGIN");
        await other.query(
          "SELECT pg_advisory_xact_lock(hashtextextended('atlas.chart-conversion',0))",
        );
        assert.deepEqual(await convert(held), {
          status: "busy",
          reason: null,
          charts: [],
        });
        // The preview takes no lock: it still says what a run would do.
        assert.equal(
          (await conversion.previewDocument(held)).status,
          "would-convert",
        );
        assert.equal((await row(held)).head_revision_id, before);
        assert.deepEqual(await chartsOf(held), {});
        await other.query("COMMIT");
      } finally {
        await other.end();
      }
      await converted(held);
    },
  );

  await t.test(
    "a copy made after the conversion shows the original's charts and needs none of its own",
    async () => {
      const late = await create(bob, team, "Late", "doc", doc("Late", revenue));
      await publish(late);
      await converted(late);
      const [chart] = Object.values(await chartsOf(late));
      await publish(late);
      assert.equal(
        (await row(chart.id)).published_revision_id,
        chart.head_revision_id,
      );
      const copy = await copyOf(carol, late);
      assert.equal((await convert(copy)).status, "unchanged");
      assert.deepEqual(await chartsOf(copy), {});
      assert.deepEqual(await pinsOf((await row(copy)).head_revision_id), [
        chart.head_revision_id,
      ]);
    },
  );

  await t.test(
    "chart blocks of a copy and its original become one chart each",
    async () => {
      const blocks = createBlockServices({
        store,
        tenantId,
        clock: Date.now,
        administratorEvidence,
      });
      const kit = await create(bob, team, "Kit", "doc", "# Kit\n");
      const block = (
        await blocks.create({
          actor: bob.actor,
          documentId: kit,
          input: {
            kind: "chart",
            title: "Sales",
            definition:
              "type: bar\ntitle: Sales\ndata: |\n  Quarter,Sales\n  Q1,311\n  Q2,312\n",
          },
          requestId: randomUUID(),
        })
      ).value;
      await save(bob, kit, doc("Kit", `::block{ref="blk/${block.id}"}`));
      await publish(kit);
      const copy = await copyOf(carol, kit);
      await converted(copy);
      await converted(kit);
      const [mine] = Object.values(await chartsOf(copy)),
        [theirs] = Object.values(await chartsOf(kit));
      assert.equal(mine.published_as, theirs.id);
      assert.deepEqual(placedIn(await headText(kit)), [theirs.id]);
      assert.match(await textOf(theirs.head_revision_id), /\b311\b/);
      await approve(await proposeCopy(carol, copy, kit));
      assert.deepEqual(placedIn(await publishedText(kit)), [theirs.id]);
      assert.equal(Object.keys(await chartsOf(kit)).length, 1);
    },
  );

  await t.test(
    "running it again changes nothing, and old text that comes back finds its chart",
    async () => {
      const again = await create(
        bob,
        team,
        "Again",
        "doc",
        doc("Again", revenue, costs),
      );
      const old1 = (await row(again)).head_revision_id;
      await converted(again);
      const [before, charts] = [await row(again), await chartsOf(again)];
      assert.equal((await convert(again)).status, "unchanged");
      assert.deepEqual(await row(again), before);
      // The text as an older editor saves it back.
      await save(bob, again, await textOf(old1));
      assert.match(await headText(again), /:::chart\{type=bar/);
      await converted(again);
      assert.deepEqual(await chartsOf(again), charts);
      assert.equal(
        await headText(again),
        await textOf(before.head_revision_id),
      );
      // Every version keeps the text it had.
      assert.match(await textOf(old1), /:::chart\{type=bar/);
    },
  );

  /** Restores `revisionId` of document `id` as `who`; the revision it answers. */
  const restoreRevision = async (who, id, revisionId) =>
    ok(
      await http(who, "POST", `/api/v1/documents/${id}/restore`, {
        ifMatch: await etagOf("document", id),
        body: {
          revisionId,
          expectedRevisionId: (await row(id)).head_revision_id,
          summary: "Back",
        },
      }),
      201,
    );

  await t.test(
    "an earlier version is read with its charts converted, and stays as it was stored",
    async () => {
      const past = await create(
        bob,
        team,
        "Past",
        "doc",
        doc("Past", revenue, costs),
      );
      const old1 = (await row(past)).head_revision_id;
      const publicationId = await publish(past);
      const changed = await save(bob, past, doc("Past", revenue, costsChanged));
      const path = `documents/${past}/revisions/${old1}`;
      // Before the conversion: the stored text.
      const plain = ok(await get(bob, path));
      assert.equal("convertedCharts" in plain, false);
      const { revisionId: head } = await converted(past);
      const charts = await chartsOf(past);
      const before = await counts("revisions", "documents");
      const stored = await textOf(old1);

      const read = ok(await get(bob, path));
      assert.equal(read.id, old1);
      assert.equal(read.contentHash, `sha256:${sha(stored)}`);
      assert.equal(placedIn(read.yaml)[0], charts.Revenue.id);
      // The costs changed before the conversion: a chart nobody has.
      assert.notEqual(placedIn(read.yaml)[1], charts.Costs.id);
      assert.deepEqual(
        read.convertedCharts.map((chart) => chart.reference),
        placedIn(read.yaml).map((id) => `ws/${id}`),
      );
      assert.match(read.convertedCharts[1].yaml, /211/);
      const { items } = ok(await get(bob, `documents/${past}/revisions`));
      assert.deepEqual(
        items.map((item) => [item.id, item.convertedCharts?.length ?? 0]),
        [
          [head, 0],
          [changed, 2],
          [old1, 2],
        ],
      );
      assert.equal(items[2].yaml, read.yaml);

      const snapshot = ok(await get(bob, `${path}/snapshot`));
      assert.equal(snapshot.root.yaml, read.yaml);
      assert.deepEqual(snapshot.root.convertedCharts, read.convertedCharts);
      assert.equal(snapshot.root.contentHash, read.contentHash);
      const latest = ok(
        await get(bob, `documents/${past}/revisions/${head}/snapshot`),
      );
      assert.equal("convertedCharts" in latest.root, false);

      // Both sides are compared as they are read.
      const compared = ok(
        await get(
          bob,
          `documents/${past}/compare?baseRevisionId=${old1}&targetRevisionId=${changed}`,
        ),
      );
      assert.ok(!compared.exactYamlDiff.includes(":::chart"));
      const history = ok(
        await get(
          bob,
          `documents/${past}/history/compare?from=${old1}&to=${changed}`,
        ),
      );
      assert.ok(
        !history.hunks.some((h) => h.lines.some((l) => l.includes(":::"))),
      );

      // The published version: Alice, who only reads, sees what it said and
      // cannot open the chart it became.
      const publication = (options) =>
        reads.publicationSnapshot({
          actor: alice.actor,
          publicationId,
          ...options,
        });
      const asked = await publication({ convertCharts: true });
      const root = asked.snapshot.root;
      // The same charts, but never the asset one became: a publication says
      // nothing of what the draft held when it was converted.
      const shown = [placeholderChartId(1), placeholderChartId(2)];
      assert.deepEqual(placedIn(root.yaml), shown);
      assert.deepEqual(
        root.convertedCharts,
        read.convertedCharts.map((chart, i) => ({
          ...chart,
          reference: `ws/${shown[i]}`,
        })),
      );
      assert.ok(!JSON.stringify(asked).includes(charts.Revenue.id));
      const published = await reads.publishedDocument({
        actor: alice.actor,
        documentId: past,
        convertCharts: true,
      });
      assert.equal(published.snapshot.root.yaml, root.yaml);
      assert.equal(
        (await get(alice, `documents/${charts.Revenue.id}/published`)).status,
        404,
      );
      // Whoever saves or merges a published text gets the stored one.
      assert.equal((await publication()).snapshot.root.yaml, stored);
      await assert.rejects(
        publication({ convertCharts: "yes" }),
        (error) => error.code === "invalid-input",
      );
      // Who may not read the history gets nothing of it.
      assert.equal(
        (await get(alice, `documents/${past}/revisions/${changed}`)).status,
        404,
      );

      // None of these reads wrote anything.
      assert.deepEqual(await counts("revisions", "documents"), before);
      // A later version of the chart never shows in the old text.
      await save(
        bob,
        charts.Revenue.id,
        (await headText(charts.Revenue.id)).replace("111", "119"),
      );
      const again = ok(await get(bob, path));
      assert.deepEqual(again.convertedCharts, read.convertedCharts);
      assert.equal(await textOf(old1), stored);
    },
  );

  await t.test(
    "an earlier version's converted text is not saved back, and a copy of a publication takes the stored one",
    async () => {
      const shown = await create(
        bob,
        team,
        "Shown",
        "doc",
        doc("Shown", revenue, costs),
      );
      await publish(shown);
      const stored = await publishedText(shown);
      await converted(shown);
      // The converted text of the publication names charts that exist nowhere.
      const { snapshot } = await reads.publishedDocument({
        actor: carol.actor,
        documentId: shown,
        convertCharts: true,
      });
      assert.deepEqual(placedIn(snapshot.root.yaml), [
        placeholderChartId(1),
        placeholderChartId(2),
      ]);
      // A copy is made of what is stored: its charts are its own.
      const copy = await copyOf(carol, shown);
      assert.equal(await headText(copy), stored);
      await converted(copy);
      assert.deepEqual(placedIn(await headText(copy)), [
        (await chartsOf(copy)).Revenue.id,
        (await chartsOf(copy)).Costs.id,
      ]);
      // Neither the shared document nor the private draft takes the shown text.
      for (const [who, id] of [
        [bob, shown],
        [carol, copy],
      ]) {
        const before = await row(id);
        await assert.rejects(
          save(who, id, snapshot.root.yaml, await baseOf(id)),
          (error) =>
            error.code === "invalid-content" &&
            error.diagnostics.filter((d) => d.message === PLACEHOLDER_MESSAGE)
              .length === 2,
        );
        assert.equal((await row(id)).head_revision_id, before.head_revision_id);
      }
    },
  );

  await t.test(
    "a restored version's charts are converted with it, and an unchanged chart is placed again",
    async () => {
      const back = await create(
        bob,
        team,
        "Back",
        "doc",
        doc("Back", revenue, costs),
      );
      const old1 = (await row(back)).head_revision_id;
      await converted(back);
      const charts = await chartsOf(back);
      const answered = await restoreRevision(bob, back, old1);
      const head = await row(back);
      assert.equal(answered.id, head.head_revision_id);
      assert.deepEqual(placedIn(await headText(back)), [
        charts.Revenue.id,
        charts.Costs.id,
      ]);
      assert.deepEqual(await chartsOf(back), charts);
      assert.deepEqual(
        (await pinsOf(head.head_revision_id)).sort(),
        [charts.Revenue, charts.Costs].map((c) => c.head_revision_id).sort(),
      );
      // The restored text is the version before it, and names where it is from.
      const between = await revision(answered.parentRevisionId);
      assert.equal(between.restoredFromRevisionId, old1);
      assert.equal(await textOf(between.id), await textOf(old1));

      // A chart somebody changed since keeps its change; the old one is new.
      await save(
        bob,
        charts.Costs.id,
        (await headText(charts.Costs.id)).replace("211", "219"),
      );
      const edited = await headText(charts.Costs.id);
      await restoreRevision(bob, back, old1);
      const [first, second] = placedIn(await headText(back));
      assert.equal(first, charts.Revenue.id);
      assert.notEqual(second, charts.Costs.id);
      assert.match(await headText(second), /211/);
      assert.equal(await headText(charts.Costs.id), edited);
    },
  );

  await t.test(
    "a restore the conversion refuses, or of a document never converted, brings back the stored text",
    async () => {
      const waits = await create(
        bob,
        team,
        "Waits",
        "doc",
        doc("Waits", revenue),
      );
      const old1 = (await row(waits)).head_revision_id;
      await converted(waits);
      await propose(bob, waits);
      const kept = await restoreRevision(bob, waits, old1);
      assert.equal(kept.restoredFromRevisionId, old1);
      assert.equal(await headText(waits), await textOf(old1));

      const never = await create(
        bob,
        team,
        "Never",
        "doc",
        doc("Never", revenue),
      );
      const first = (await row(never)).head_revision_id;
      await save(bob, never, doc("Never", costs));
      const restored = await restoreRevision(bob, never, first);
      assert.equal(restored.restoredFromRevisionId, first);
      assert.equal(await headText(never), await textOf(first));
      assert.deepEqual(await chartsOf(never), {});
    },
  );

  await t.test(
    "a draft is still its author's to publish after the conversion",
    async () => {
      const shared = await create(
        bob,
        team,
        "Shared draft",
        "doc",
        doc("Shared", revenue),
      );
      const published = await publish(shared);
      await save(carol, shared, doc("Shared", revenue, costs), published);
      await converted(shared);
      const head = await revision((await row(shared)).head_revision_id);
      assert.equal(head.actorId, carol.actor.id);
      assert.equal(head.reviewBasePublicationId, published);
      const charts = await chartsOf(shared);
      for (const title of ["Costs", "Revenue"]) {
        assert.equal(charts[title].owner_id, bob.actor.id, title);
        assert.equal(charts[title].changed, title === "Costs", title);
      }
      await approve(await propose(carol, shared));
      assert.deepEqual(placedIn(await publishedText(shared)), [
        charts.Revenue.id,
        charts.Costs.id,
      ]);
    },
  );

  await t.test(
    "a document someone edits, or with changes waiting for approval, is left alone",
    async () => {
      const busy = await create(bob, team, "Busy", "doc", doc("Busy", revenue));
      const before = await row(busy);
      const skips = async (reason) => {
        const result = await convert(busy);
        assert.deepEqual([result.status, result.reason], ["skipped", reason]);
        assert.deepEqual(await row(busy), before);
        assert.deepEqual(await chartsOf(busy), {});
      };
      await edits(carol, busy);
      await skips("editing");
      await stopsEditing(carol, busy);
      const proposal = await propose(bob, busy);
      await skips("proposal");
      await approve(proposal);
      await converted(busy);
    },
  );

  await t.test(
    "a published chart keeps its releases and its proof when its document is converted",
    async () => {
      const mixed = await create(
        bob,
        team,
        "Mixed",
        "doc",
        doc("Mixed", revenue),
      );
      await converted(mixed);
      const { Revenue } = await chartsOf(mixed);
      await publish(mixed);
      // An older editor adds an old chart beside the new one.
      await save(bob, mixed, `${await headText(mixed)}\n${costs}\n`);
      const before = [
        await row(Revenue.id),
        await store.read((tx) =>
          tx.query(
            "SELECT id FROM revisions WHERE document_id=$1 ORDER BY created_at,id",
            [Revenue.id],
          ),
        ),
      ];
      await converted(mixed);
      assert.deepEqual(await row(Revenue.id), before[0]);
      assert.deepEqual(
        (
          await store.read((tx) =>
            tx.query(
              "SELECT id FROM revisions WHERE document_id=$1 ORDER BY created_at,id",
              [Revenue.id],
            ),
          )
        ).rows,
        before[1].rows,
      );
      assert.equal(Object.keys(await chartsOf(mixed)).length, 2);
      const changed = await textOf(Revenue.head_revision_id);
      await save(bob, Revenue.id, changed.replace("111", "888"));
      await save(
        bob,
        mixed,
        (await headText(mixed)).replace("# Mixed", "# Mixed again"),
      );
      await publish(mixed);
      const read = await get(alice, `documents/${Revenue.id}/published`);
      ok(read);
      assert.match(read.body, /\b888\b/);
    },
  );

  await t.test(
    "a conversion is nobody's work: history names it, Recents, Home and statistics pass over it, and nobody is told",
    async () => {
      const diary = await create(
        bob,
        team,
        "Diary",
        "doc",
        doc("Diary", revenue),
      );
      const saved = (await row(diary)).head_revision_id;
      await publish(diary);
      const recentOf = async (who) =>
        ok(await get(who, "me/recent?limit=50")).items.filter((item) =>
          JSON.stringify(item).includes(diary),
        );
      const sinceOf = async (who) =>
        ok(await get(who, "me/since?limit=20")).items.filter((item) =>
          JSON.stringify(item).includes(diary),
        );
      // Today's numbers, as tomorrow's roll-up counts them.
      const stats = createStatsServices({
        store,
        tenantId,
        clock: () => Date.now() + 24 * 3600 * 1000,
        administratorEvidence,
        ...compatibility,
        views: createViewServices({
          store,
          tenantId,
          clock: Date.now,
          administratorEvidence,
          directory,
          ...compatibility,
        }),
      });
      const numbers = async () => {
        const day = utcDay(Date.now());
        await stats.rollupDay(day);
        return [
          (
            await db.query(
              "SELECT * FROM stats_asset_daily ORDER BY document_id",
            )
          ).rows,
          (await db.query("SELECT * FROM stats_user_daily ORDER BY subject_id"))
            .rows,
        ].map((rows) =>
          rows.map(({ rolled_up_at: _at, ...rest }) => JSON.stringify(rest)),
        );
      };
      const before = [
        await recentOf(bob),
        await recentOf(dana),
        await sinceOf(dana),
        await numbers(),
        await counts("notification_entries"),
      ];
      const { revisionId } = await converted(diary);
      assert.deepEqual(
        [
          await recentOf(bob),
          await recentOf(dana),
          await sinceOf(dana),
          await numbers(),
          await counts("notification_entries"),
        ],
        before,
      );
      const history = async (query = "") =>
        ok(await get(bob, `documents/${diary}/history${query}`)).items;
      const all = await history();
      assert.deepEqual(
        all.map((entry) => [entry.id, entry.converted === true]),
        [
          [revisionId, true],
          [saved, false],
        ],
      );
      assert.equal(all[0].summary, CONVERSION_SUMMARY);
      assert.deepEqual(
        (await history("?filter=mine")).map((entry) => entry.id),
        [saved],
      );
      const [chart] = Object.values(await chartsOf(diary));
      assert.equal(
        (await history().then(() => get(bob, `documents/${chart.id}/history`)))
          .json.items[0].converted,
        true,
      );
    },
  );

  // Carol's own folder, published to Public as a whole.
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
  const carolHome = (
    await personalFolders(folders, {
      actor: carol.actor,
      requestId: randomUUID(),
    })
  ).children["personal-documents"].id;
  const planOf = async (folderId) =>
    ok(
      await http(carol, "POST", `/api/v1/folders/${folderId}/publish-preview`, {
        body: {},
      }),
    );

  for (const order of ["source first", "Public first"])
    await t.test(
      `a document published with its folder keeps one chart in Public, ${order}`,
      async () => {
        const source = (
          await folders.create({
            actor: carol.actor,
            input: {
              parentId: carolHome,
              name: `Quarter, ${order}`,
              accessMode: "inherited",
              grants: [],
            },
            requestId: randomUUID(),
          })
        ).value.id;
        const note = await create(
          carol,
          source,
          `Note, ${order}`,
          "doc",
          doc("Note", revenue, costs),
        );
        const asked = await http(carol, "POST", "/api/v1/folder-publications", {
          body: { sourceFolderId: source, destinationFolderId: assets },
        });
        const { id } = ok(asked, 201);
        assert.equal(
          (await convert(note)).reason,
          "folder-publication",
          "not while its folder waits for approval",
        );
        const approved = await call(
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
        assert.ok([200, 201].includes(approved.status), approved.body);
        const open = (await row(note)).published_as;
        assert.notEqual(open, null);
        const publication = (await row(open)).publication_id;
        for (const target of order === "source first"
          ? [note, open]
          : [open, note])
          await converted(target);
        assert.equal((await row(open)).publication_id, publication);
        const mine = await chartsOf(note),
          theirs = await chartsOf(open);
        for (const title of ["Costs", "Revenue"])
          assert.equal(mine[title].published_as, theirs[title].id);

        // Nobody changed anything: there is nothing to publish again.
        const plan = await planOf(source);
        assert.deepEqual(plan.blockers, [{ code: "nothing-to-publish" }]);
        assert.deepEqual(
          plan.items.filter((item) => item.action !== "unchanged"),
          [],
        );
        await save(
          carol,
          mine.Costs.id,
          (await textOf(mine.Costs.head_revision_id)).replace("211", "611"),
        );
        ok(
          await http(carol, "POST", "/api/v1/folder-publications", {
            body: { sourceFolderId: source },
          }),
          201,
        );
        const after = await chartsOf(open);
        assert.deepEqual(
          Object.values(after).map((c) => c.id),
          Object.values(theirs).map((c) => c.id),
        );
        assert.deepEqual(placedIn(await publishedText(open)), [
          theirs.Revenue.id,
          theirs.Costs.id,
        ]);
        assert.match(await publishedText(theirs.Costs.id), /\b611\b/);
        assert.match(await publishedText(theirs.Revenue.id), /\b111\b/);
      },
    );

  // -- comments ---------------------------------------------------------------
  const comment = async (who, documentId, anchor) =>
    ok(
      await http(who, "POST", `/api/v1/documents/${documentId}/comments`, {
        body: { anchor, body: "Is this right?" },
      }),
      201,
    ).thread.id;
  const thread = async (id) =>
    (
      await db.query(
        "SELECT anchor,published_anchor,orphaned,status FROM comment_threads WHERE id=$1",
        [id],
      )
    ).rows[0];
  const onChart = (blockId, rest = {}) => ({ kind: "chart", blockId, ...rest });
  const onPlaced = (blockId, chartId, rest = {}) => ({
    kind: "embed",
    blockId,
    ref: `ws/${chartId}`,
    ...rest,
  });
  const sales = [
    ':::chart{type=bar title="Sales" id=chart-sales}',
    "Region,Sales,Cost",
    "North,10,4",
    "South,7,3",
    ":::",
  ].join("\n");
  // A filled map: no chart asset draws one yet, so it stays in the text.
  const words = [
    ':::chart{type=choropleth title="Words"}',
    "Country,Value",
    "DE,1",
    "FR,2",
    ":::",
  ].join("\n");

  await t.test(
    "comments stay on their charts, for editors and for readers of the published version",
    async () => {
      const part = { series: "Cost", category: "North" };
      const body = (...lines) =>
        ["# Data {#data}", ...lines, "# More {#more}", costs].join("\n\n") +
        "\n";
      const id = await create(
        bob,
        team,
        "Commented",
        "doc",
        body(sales, words, revenue),
      );
      const asked = await comment(
        bob,
        id,
        onChart("data", { chartId: "chart-sales", series: "Cost" }),
      );
      const firstVersion = await publish(id);
      const reader = await comment(
        alice,
        id,
        onChart("data", { chartId: "chart-sales", ...part }),
      );
      const place = {
        value: await comment(
          bob,
          id,
          onChart("data", { chartIndex: 3, series: "Value", category: "Q2" }),
        ),
        unnamed: await comment(bob, id, onChart("more", { category: "Q1" })),
        kept: await comment(bob, id, onChart("data", { chartIndex: 2 })),
        section: await comment(bob, id, { kind: "block", blockId: "data" }),
        resolved: await comment(
          bob,
          id,
          onChart("data", { chartIndex: 3, series: "Value" }),
        ),
      };
      ok(
        await http(bob, "PATCH", `/api/v1/comments/${place.resolved}`, {
          body: { status: "resolved" },
        }),
      );
      // Bob renames a column: the comment on it waits without a place.
      await save(
        bob,
        id,
        body(sales.replace("Sales,Cost", "Sales,Spend"), words, revenue),
      );
      assert.equal((await thread(asked)).orphaned, true);

      await converted(id);
      const charts = await chartsOf(id);
      assert.deepEqual(Object.keys(charts), ["Costs", "Revenue", "Sales"]);
      const now = async (threadId) => {
        const { anchor, orphaned } = await thread(threadId);
        assert.equal(orphaned, false);
        return anchor;
      };
      assert.deepEqual(await now(asked), onPlaced("data", charts.Sales.id));
      assert.deepEqual(
        await now(place.value),
        onPlaced("data", charts.Revenue.id, {
          series: "Value",
          category: "Q2",
        }),
      );
      assert.deepEqual(
        await now(place.unnamed),
        onPlaced("more", charts.Costs.id, { category: "Q1" }),
      );
      assert.deepEqual(
        await now(place.resolved),
        onPlaced("data", charts.Revenue.id, { series: "Value" }),
      );
      assert.equal((await thread(place.resolved)).status, "resolved");
      // The chart that stays in the text is the only one there now.
      assert.deepEqual(
        await now(place.kept),
        onChart("data", { chartIndex: 1 }),
      );
      assert.deepEqual(await now(place.section), {
        kind: "block",
        blockId: "data",
      });
      // Alice reads the published version, and there her comment is where it was.
      const published = onChart("data", { chartId: "chart-sales", ...part });
      assert.deepEqual(await now(reader), onPlaced("data", charts.Sales.id));
      assert.deepEqual((await thread(reader)).published_anchor, published);
      assert.deepEqual(
        ok(await get(alice, `comments/${reader}`)).thread.anchor,
        published,
      );
      // She comments on that version again, after the conversion.
      const later = await comment(
        alice,
        id,
        onChart("data", { chartIndex: 3, category: "Q1" }),
      );
      assert.deepEqual(
        await now(later),
        onPlaced("data", charts.Revenue.id, { category: "Q1" }),
      );
      assert.deepEqual(
        ok(await get(alice, `comments/${later}`)).thread.anchor,
        onChart("data", { chartIndex: 3, category: "Q1" }),
      );

      // The placed chart moves to the other section, and is published there.
      const text = await headText(id);
      const placement = text
        .split("\n")
        .find((line) => line.includes(charts.Revenue.id));
      await save(
        bob,
        id,
        `${text.replace(`${placement}\n`, "")}\n${placement}\n`,
      );
      assert.notEqual(await publish(id), firstVersion);
      const moved = onPlaced("more", charts.Revenue.id, { category: "Q1" });
      assert.deepEqual(await now(later), moved);
      assert.deepEqual((await thread(later)).published_anchor, moved);
      assert.deepEqual(
        ok(await get(alice, `comments/${later}`)).thread.anchor,
        moved,
      );
    },
  );

  await t.test(
    "comments on an original's charts move when it receives a converted copy",
    async () => {
      const body = (...lines) =>
        ["# Data {#data}", ...lines].join("\n\n") + "\n";
      const id = await create(bob, team, "Received", "doc", body(sales, costs));
      const base = await publish(id);
      const value = { series: "Cost", category: "South" };
      const editor = await comment(
        bob,
        id,
        onChart("data", { chartId: "chart-sales", ...value }),
      );
      const reader = await comment(
        alice,
        id,
        onChart("data", { chartIndex: 2 }),
      );
      const copy = await copyOf(carol, id);
      const own = await comment(
        carol,
        copy,
        onChart("data", { chartIndex: 2 }),
      );
      await converted(copy);
      const inCopy = await chartsOf(copy);
      assert.deepEqual(
        (await thread(own)).anchor,
        onPlaced("data", inCopy.Costs.id),
      );
      assert.deepEqual(
        (await thread(editor)).anchor,
        onChart("data", { chartId: "chart-sales", ...value }),
      );
      await save(
        carol,
        copy,
        (await headText(copy)).replace("# Data", "# The data"),
        base,
      );
      await approve(await proposeCopy(carol, copy, id));
      const charts = await chartsOf(id);
      assert.deepEqual(Object.keys(charts), ["Costs", "Sales"]);
      for (const [from, anchor] of [
        [editor, onPlaced("data", charts.Sales.id, value)],
        [reader, onPlaced("data", charts.Costs.id)],
      ]) {
        const at = await thread(from);
        assert.equal(at.orphaned, false);
        assert.deepEqual(at.anchor, anchor);
      }
      assert.deepEqual(
        ok(await get(alice, `comments/${reader}`)).thread.anchor,
        onPlaced("data", charts.Costs.id),
      );
    },
  );

  await t.test(
    "a converted chart whose record is gone keeps its own content as a draft",
    async () => {
      const brief = await create(
        bob,
        team,
        "Brief",
        "doc",
        doc("Brief", revenue, costs),
      );
      const published = await publish(brief);
      const copy = await copyOf(carol, brief);
      await save(carol, copy, doc("Brief", revenue, costsChanged), published);
      await converted(brief);
      await converted(copy);
      const { Costs } = await chartsOf(brief);
      // As after a restore that could not bring the record back.
      await db.query("SET session_replication_role=replica");
      await db.query("DELETE FROM chart_conversions WHERE chart_id=$1", [
        Costs.id,
      ]);
      await db.query("SET session_replication_role=origin");
      await approve(await proposeCopy(carol, copy, brief));
      assert.match(await publishedText(Costs.id), /\b911\b/);
      assert.match(await headText(Costs.id), /\b211\b/);
    },
  );

  await t.test(
    "a restore can record a converted chart that has left its document, and only a new one",
    async () => {
      const left = await create(bob, team, "Left", "doc", doc("Left", revenue));
      const source = (await row(left)).head_revision_id;
      await converted(left);
      const { Revenue } = await chartsOf(left);
      const made = await revision(Revenue.head_revision_id);
      const chartId = randomUUID();
      const record = (tx, id, revisionId) =>
        tx.chartConversions.recordChart({
          chartId: id,
          chartRevisionId: revisionId,
          documentId: left,
          sourceRevisionId: source,
          source: {
            name: null,
            title: "Revenue",
            hash: made.contentHash,
            occurrence: 0,
          },
          changedFromPublication: false,
        });
      await store.transaction(async (tx) => {
        const chart = await tx.documents.createWithRevision({
          id: chartId,
          folderId: team,
          ownerId: bob.actor.id,
          title: "Revenue, in the library",
          kind: "chart",
          visibility: "shared",
          revision: {
            sourceBytes: made.sourceBytes,
            actorId: bob.actor.id,
            schemaVersion: "1",
            rendererVersion: made.rendererVersion,
            summary: "",
            valid: true,
            diagnostics: [],
            reviewBasePublicationId: null,
            dependencies: [],
          },
          audit: fixtureAudit(bob),
        });
        await tx.chartConversions.recordRevision({
          revisionId: chart.headRevisionId,
          documentId: chartId,
        });
        await record(tx, chartId, chart.headRevisionId);
      });
      const listed = await store.read((tx) => tx.chartConversions.list(left));
      assert.deepEqual(
        Object.fromEntries(listed.map((m) => [m.chartId, m.owned])),
        { [Revenue.id]: true, [chartId]: false },
      );
      // A chart that was there before the transaction cannot be given one.
      await db.query("SET session_replication_role=replica");
      await db.query("DELETE FROM chart_conversions WHERE chart_id=$1", [
        Revenue.id,
      ]);
      await db.query("SET session_replication_role=origin");
      await assert.rejects(
        store.transaction((tx) =>
          record(tx, Revenue.id, Revenue.head_revision_id),
        ),
      );
    },
  );

  await t.test(
    "the content backup holds what the conversion recorded and the versions it refers to",
    async () => {
      const kept = await create(
        bob,
        team,
        "Kept",
        "doc",
        doc("Kept", revenue, costs),
      );
      const published = await publish(kept);
      const draft = await save(
        carol,
        kept,
        doc("Kept", revenue, costsChanged),
        published,
      );
      await converted(kept);
      const charts = await chartsOf(kept);
      await save(
        bob,
        charts.Revenue.id,
        (await textOf(charts.Revenue.head_revision_id)).replace("111", "444"),
      );
      const backup = createBackupStore({
        connectionString: url.href,
        ssl: false,
      });
      const files = new Map();
      try {
        await createBackupExportServices({
          store: backup,
          tenantId,
        }).exportBackup({
          writer: {
            writeDocument: async (f) => files.set(f.path, Buffer.from(f.bytes)),
            writeManifest: async () => {},
            verify: async () => {},
          },
        });
      } finally {
        await backup.close();
      }
      const json = (path) => JSON.parse(files.get(`${path}.json`));
      const details = (id) => json(`content-details/documents/${id}`);
      const referred = (id) =>
        json(`review-history/pinned/${id}`).revisions.map((r) => [
          r.revisionId,
          r.converted,
        ]);
      assert.deepEqual(details(kept).headConversion, {
        authoredRevisionId: draft,
      });
      assert.equal(details(kept).convertedFrom, null);
      assert.deepEqual(referred(kept), [[draft, null]]);
      // Bob changed this chart since: its first version is there too.
      assert.equal(details(charts.Revenue.id).headConversion, null);
      assert.deepEqual(referred(charts.Revenue.id), [
        [charts.Revenue.head_revision_id, { authoredRevisionId: null }],
      ]);
      // Nobody changed this one: its current version is its first.
      assert.deepEqual(details(charts.Costs.id).headConversion, {
        authoredRevisionId: null,
      });
      assert.equal(
        files.has(`review-history/pinned/${charts.Costs.id}.json`),
        false,
      );
      for (const title of ["Costs", "Revenue"]) {
        const {
          rows: [m],
        } = await db.query(
          "SELECT * FROM chart_conversions WHERE chart_id=$1",
          [charts[title].id],
        );
        assert.deepEqual(details(charts[title].id).convertedFrom, {
          documentId: kept,
          sourceRevisionId: draft,
          chartRevisionId: charts[title].head_revision_id,
          blockId: null,
          sourceName: m.source_name,
          sourceTitle: title,
          sourceHash: m.source_hash,
          occurrence: m.occurrence,
          changedFromPublication: title === "Costs",
          createdAt: m.created_at.toISOString(),
        });
      }
      // Every version the conversion wrote that is here says so.
      const { rows } = await db.query(
        "SELECT revision_id,authored_revision_id FROM revision_conversions",
      );
      const wrote = new Map(
        rows.map((r) => [r.revision_id, r.authored_revision_id]),
      );
      for (const [path, bytes] of files) {
        if (!/^review-history\/(documents|folders|pinned)\//.test(path))
          continue;
        for (const r of JSON.parse(bytes).revisions)
          assert.deepEqual(
            r.converted,
            wrote.has(r.revisionId)
              ? { authoredRevisionId: wrote.get(r.revisionId) }
              : null,
            r.revisionId,
          );
      }
    },
  );

  await t.test(
    "the command over all documents: preview, a stopped run, and running again",
    async () => {
      const whole = await create(
        bob,
        team,
        "Run, whole",
        "doc",
        doc("Run", revenue, costs),
      );
      const before = await publish(whole);
      const partly = await create(
        bob,
        team,
        "Run, partly",
        "doc",
        // A filled map stays in the text. Saving refuses a chart with unreadable data.
        doc(
          "Run",
          revenue,
          [
            ':::chart{type=choropleth title="Private words"}',
            "Country,Value",
            "DE,3",
            ":::",
          ].join("\n"),
        ),
      );
      const busy = await create(bob, team, "Run, busy", "doc", doc("B", costs));
      await edits(carol, busy);

      // The app's own role, as the grants file makes it, and nothing more.
      const { rowCount } = await admin.query(
        "SELECT 1 FROM pg_roles WHERE rolname='atlas_runtime'",
      );
      if (!rowCount) {
        await admin.query("CREATE ROLE atlas_runtime NOLOGIN");
        roles.push("atlas_runtime");
      }
      await db.query(
        await readFile(
          new URL(
            "../../infra/azure/sql/20-runtime-grants.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      const login = `atlas_convert_${randomBytes(6).toString("hex")}`;
      const secret = randomBytes(16).toString("hex");
      await admin.query(
        `CREATE ROLE ${login} LOGIN PASSWORD '${secret}' IN ROLE atlas_runtime`,
      );
      roles.unshift(login);
      const asApp = new URL(url);
      asApp.username = login;
      asApp.password = secret;
      const command = async (argv, createConversion) => {
        const lines = [];
        const exit = await runConvertCharts({
          argv,
          env: {
            ATLAS_CHART_CONVERSION_DATABASE_URL: asApp.href,
            ATLAS_CHART_CONVERSION_DATABASE_TLS: "disable",
          },
          write: (line) => lines.push(line),
          deps: { createConversion },
        });
        assert.equal(exit, 0, JSON.stringify(lines));
        assert.doesNotMatch(JSON.stringify(lines), /Private|Revenue|Costs|Run/);
        return {
          totals: lines.at(-1),
          of: (id) => lines.find((line) => line.documentId === id),
        };
      };
      /** Everything a conversion writes, as it is now. */
      const state = async () =>
        (
          await db.query(`SELECT
            (SELECT md5(string_agg(d::text,'|' ORDER BY d.id)) FROM documents d) AS documents,
            (SELECT count(*) FROM revisions) AS revisions,
            (SELECT count(*) FROM revision_conversions) AS conversions,
            (SELECT count(*) FROM chart_conversions) AS charts,
            (SELECT count(*) FROM audit) AS audit`)
        ).rows[0];

      // However few documents one step looks at, all of them are found, and a
      // step that finds none goes on from the last one it looked at.
      const steps = async (limit) => {
        const { candidates } = createChartConversionServices({ store });
        const found = [];
        let empty = 0;
        for (let after = null, page; ; after = page.next) {
          page = await candidates({ after, limit });
          assert.ok(page.documents.length <= limit);
          if (!page.documents.length) empty++;
          found.push(...page.documents);
          if (page.next === null) return { found, empty };
          assert.ok(after === null || page.next > after);
        }
      };
      const plain = await create(bob, team, "Run, none", "doc", "# Words\n");
      const { found, empty } = await steps(1);
      assert.ok(empty >= 1);
      assert.deepEqual(found, (await steps(1000)).found);
      const ids = found.map((document) => document.id);
      for (const id of [whole, partly, busy]) assert.ok(ids.includes(id));
      assert.ok(!ids.includes(plain));
      assert.equal(found.find((d) => d.id === whole).published, true);

      const untouched = await state();
      // A person's open transaction does not hold a preview up.
      const person = new pg.Client({ connectionString: url.href });
      await person.connect();
      let preview;
      try {
        await person.query("BEGIN");
        await person.query("SELECT id FROM documents WHERE id=$1 FOR UPDATE", [
          whole,
        ]);
        preview = await command([]);
      } finally {
        await person.end();
      }
      assert.deepEqual(await state(), untouched);
      assert.equal(preview.totals.chartConversion, "preview");
      assert.deepEqual(preview.of(whole), {
        chartConversion: "document",
        documentId: whole,
        kind: "doc",
        status: "would-convert",
        reason: null,
        converted: 2,
        left: [],
      });
      const { left } = preview.of(partly);
      assert.deepEqual(
        left.map((chart) => chart.reasons),
        [["choropleth"]],
      );
      assert.equal(preview.of(partly).converted, 1);
      assert.equal(preview.of(busy).reason, "editing");
      assert.ok(preview.totals.converted.documents >= 2);

      // PostgreSQL refuses a write in a preview's transaction, whoever sends it.
      let refused = null;
      const writing = createChartConversionServices({
        store: {
          ...store,
          read: (fn, options) =>
            store.read(async (tx) => {
              await fn(tx);
              await tx
                .query("UPDATE public.documents SET title='x' WHERE id=$1", [
                  whole,
                ])
                .catch((error) => {
                  refused = error;
                  throw error;
                });
            }, options),
        },
      });
      await assert.rejects(writing.previewDocument(whole));
      assert.equal(refused.code, "25006");
      assert.deepEqual(await state(), untouched);

      // The database goes away after the first converted document.
      let done = 0;
      await assert.rejects(
        command(["--apply"], (context) => {
          const services = createChartConversionServices(context);
          return {
            ...services,
            convertDocument: async (id) => {
              if (done === 1) throw new StoreError("store-unavailable");
              const result = await services.convertDocument(id);
              done++;
              return result;
            },
          };
        }),
        (error) => error.code === "store-unavailable",
      );
      assert.equal(done, 1);
      const rest = await command(["--apply"]);
      assert.equal(rest.totals.chartConversion, "complete");
      assert.equal(
        rest.totals.converted.documents,
        preview.totals.converted.documents - 1,
      );
      assert.equal(Object.keys(await chartsOf(whole)).length, 2);
      assert.equal(Object.keys(await chartsOf(partly)).length, 1);
      assert.deepEqual(await chartsOf(busy), {});
      // Nothing was published: readers still have the text with the old charts.
      assert.equal((await row(whole)).publication_id, before);
      assert.ok(rest.totals.publishedOld >= 1);

      const settled = await state();
      const again = await command(["--apply"]);
      assert.deepEqual(await state(), settled);
      assert.deepEqual(again.totals.converted, { documents: 0, charts: 0 });
      // The chart left behind is reported again, for the same reason, where it
      // stands now: the converted chart above it became one line, so it is the
      // first old chart of the text, four lines higher.
      assert.deepEqual(
        again.of(partly).left,
        left.map((chart) => ({ ...chart, chart: 1, line: chart.line - 4 })),
      );
      await stopsEditing(carol, busy);
      assert.equal((await command(["--apply"])).of(busy).converted, 1);
    },
  );
});
