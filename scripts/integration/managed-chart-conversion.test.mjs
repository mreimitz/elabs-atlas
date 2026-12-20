import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { createBlockServices } from "../../server/managed/block-services.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import {
  collectChartInventory,
  formatReport,
} from "../chart-conversion-dry-run.mjs";
import { REFUSALS } from "../../server/managed/chart-conversion.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-557 milestone 1 on PostgreSQL: the chart conversion dry run reads documents holding every
 * old chart form (inline `:::chart`, a chart block placed by `::block`, a story slide chart, and
 * a scale chart that cannot convert), reports each chart against its document, and writes
 * nothing: documents, revisions, chart assets, blocks, pins and audit stay as they were, and
 * the read runs in a transaction PostgreSQL itself holds read only.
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
const CHART_BLOCK =
  "type: bar\ntitle: Revenue\ncaption: Per quarter\ndata: |\n  Quarter,Revenue\n  Q1,10\n  Q2,12\n";
const INLINE = [
  "---",
  "title: Sales",
  "---",
  "# Sales",
  "",
  ':::chart{type=bar title="Revenue" width=60% height=300}',
  "dek: Both grew",
  "recipe: secret",
  "---",
  "Quarter,Revenue,Cost",
  "Q1,10,3",
  "Q2,12,4",
  ":::",
  "",
  ":::chart{type=scale}",
  "Label,Low,High,Tone",
  "Risk,1,2,good",
  ":::",
  "",
  // Refused: a marker beyond the value where the scale stops.
  ":::chart{type=scale}",
  "markers: [{ at: 3 }]",
  "stop: { at: 2 }",
  "---",
  "Label,Low,High,Tone",
  "Risk,1,2,good",
  ":::",
  "",
].join("\n");
const STORY = [
  "---",
  "title: Review",
  "---",
  "# Results",
  "",
  ":::chart{#e-rev type=line title=Trend}",
  "Month,Visits",
  "Jan,10",
  "Feb,14",
  ":::",
  "",
].join("\n");

test("the chart conversion dry run on PostgreSQL reports every form and writes nothing", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_charts_${randomUUID().replaceAll("-", "")}`;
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
    };
  }
  const author = await employee("Author");
  const folder = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Charts",
        ownerIds: [author.id],
        accessMode: "restricted",
        audit: { actorId: author.id, action: "fixture", requestId: "r" },
      });
      await tx.grants.add({
        folderId: f.id,
        tenantId,
        principalType: "user",
        objectId: author.objectId,
        role: "folder-owner",
      });
      return f;
    },
    { policyMutation: true },
  );
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence: createGroupAdministratorEvidence({
      tenantId,
      groupObjectId: randomUUID(),
    }),
  };
  const content = createContentServices({
    ...settings,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const blocks = createBlockServices(settings);

  // Stored text exactly as an older Atlas wrote it, through the repository (no service writes
  // a story, and old chart forms are what the dry run must find).
  const stored = (title, kind, text) =>
    store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: folder.id,
        ownerId: author.id,
        title,
        kind,
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: author.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: author.id,
          action: "chart-conversion.fixture",
          requestId: randomUUID(),
        },
      }),
    );
  const inlineDoc = await stored("Sales", "doc", INLINE);
  const story = await stored("Review", "story", STORY);
  const plain = await stored(
    "Plain",
    "doc",
    "---\ntitle: Plain\n---\n# No charts\n",
  );

  // A chart block, placed by the document's head revision (which pins its revision 1).
  const blockDoc = (
    await content.create({
      actor: author,
      input: {
        folderId: folder.id,
        title: "Guide",
        kind: "doc",
        yaml: "# Guide\n",
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  const block = (
    await blocks.create({
      actor: author,
      documentId: blockDoc.id,
      input: { kind: "chart", title: "Revenue", definition: CHART_BLOCK },
      requestId: randomUUID(),
    })
  ).value;
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
  await content.save({
    actor: author,
    input: {
      expectedRevisionId: (await row(blockDoc.id)).head_revision_id,
      yaml: `# Guide\n\n::block{ref="blk/${block.id}"}\n`,
      schemaVersion: "1",
      summary: "Place the chart",
      reviewBasePublicationId: (await row(blockDoc.id)).publication_id,
    },
    documentId: blockDoc.id,
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: blockDoc.id,
      version: String((await row(blockDoc.id)).version),
    }),
    requestId: randomUUID(),
  });

  // Everything a conversion would write, for "nothing written".
  const snapshot = async () =>
    (
      await db.query(
        `SELECT (SELECT count(*)::int FROM documents) AS documents,
          (SELECT count(*)::int FROM documents WHERE kind='chart') AS chart_assets,
          (SELECT count(*)::int FROM revisions) AS revisions,
          (SELECT count(*)::int FROM document_blocks) AS blocks,
          (SELECT count(*)::int FROM document_block_revisions) AS block_revisions,
          (SELECT count(*)::int FROM revision_block_pins) AS pins,
          (SELECT count(*)::int FROM audit) AS audit,
          (SELECT jsonb_agg(jsonb_build_array(id,head_revision_id,version) ORDER BY id) FROM documents) AS heads`,
      )
    ).rows[0];
  const before = await snapshot();
  assert.equal(before.chart_assets, 0);

  // The read runs in one transaction PostgreSQL holds read only before its first read.
  let readOnly = null;
  const watched = {
    read: (fn, options) =>
      store.read(async (tx) => {
        const value = await fn(tx);
        readOnly = (
          await tx.query(
            "SELECT current_setting('transaction_read_only') AS on",
          )
        ).rows[0].on;
        return value;
      }, options),
  };
  const { documents, totals } = await collectChartInventory(watched, {
    pageSize: 2,
  });
  assert.equal(readOnly, "on");
  // A write in that same transaction fails in PostgreSQL itself, not by what the code checks.
  for (const write of [
    "UPDATE documents SET title='written by the dry run'",
    "DELETE FROM revisions",
    "INSERT INTO access_marks(clock_sequence) VALUES (0)",
  ]) {
    let refusal = null;
    await assert.rejects(
      collectChartInventory({
        read: (fn, options) =>
          store.read(async (tx) => {
            await fn(tx);
            await tx.query(write).catch((error) => {
              refusal = error.cause?.code ?? error.code;
              throw error;
            });
          }, options),
      }),
    );
    assert.equal(refusal, "25006", `read_only_sql_transaction: ${write}`);
  }

  const scanned = (
    await db.query(
      "SELECT count(*)::int AS n FROM documents WHERE kind IN ('doc','story')",
    )
  ).rows[0].n;
  assert.equal(documents.length, scanned, "every document read, across pages");
  assert.equal(totals.documents, scanned);
  assert.equal(totals.documentsWithCharts, 3);
  assert.equal(totals.charts, 5);
  assert.equal(totals.convertible, 4);
  assert.equal(totals.notConvertible, 1);
  assert.deepEqual(totals.byForm, { inline: 3, block: 1, story: 1 });
  assert.deepEqual(totals.byType, { bar: 2, scale: 2, line: 1 });
  assert.deepEqual(totals.byTargetForm, {
    columns: 1,
    "grouped-bars": 1,
    line: 1,
    scale: 1,
  });
  assert.equal(totals.byUnknownKey["attribute.height"], 1);
  assert.equal(totals.byUnknownKey["head.recipe"], 1);
  assert.equal(totals.placementProblems, 0);
  assert.equal(totals.openChartComments, 0);
  assert.equal(totals.trashedWithCharts, 0);

  const byId = new Map(documents.map((d) => [d.id, d]));
  const inline = byId.get(inlineDoc.id);
  assert.equal(inline.ownerId, author.id);
  assert.equal(inline.folderId, folder.id);
  assert.deepEqual(
    inline.inventory.charts.map((c) => [
      c.form,
      c.type,
      c.targetForm,
      Boolean(c.asset),
    ]),
    [
      ["inline", "bar", "grouped-bars", true],
      ["inline", "scale", "scale", true],
      // Refused: it names the form it would have become, and no chart is made of it.
      ["inline", "scale", "scale", false],
    ],
  );
  assert.deepEqual(
    inline.inventory.charts[2].refusals.map((r) => r.reason),
    [REFUSALS.pastStop],
  );
  assert.match(inline.inventory.rewritten, /::chart-asset\{ref="ws\//);
  assert.match(inline.inventory.rewritten, /:::chart\{type=scale\}\nmarkers:/);
  assert.equal(inline.inventory.rewritten.match(/:::chart\{/g).length, 1);

  const guide = byId.get(blockDoc.id);
  assert.deepEqual(guide.blocks, [
    {
      id: block.id,
      title: "Revenue",
      deleted: false,
      headNumber: 1,
      pinnedNumber: 1,
    },
  ]);
  const [blockChart] = guide.inventory.charts;
  assert.equal(blockChart.form, "block");
  assert.equal(blockChart.block.id, block.id);
  assert.equal(blockChart.targetForm, "columns");
  assert.equal(blockChart.placements.length, 1);
  assert.match(blockChart.placements[0].text, /caption="Per quarter"/);
  assert.doesNotMatch(guide.inventory.rewritten, /::block\{/);

  const slides = byId.get(story.id);
  assert.equal(slides.kind, "story");
  assert.deepEqual(
    slides.inventory.charts.map((c) => [c.form, c.type, c.targetForm]),
    [["story", "line", "line"]],
  );
  assert.match(
    slides.inventory.charts[0].placements[0].text,
    /^::chart-asset\{#e-rev ref="ws\//,
  );
  assert.deepEqual(byId.get(plain.id).inventory.charts, []);

  // The compare page asks for each old chart's attributes and text (DG-557, 2026-12-20):
  // read in the same read-only transaction, every form, and nothing else changes.
  readOnly = null;
  const drawn = await collectChartInventory(watched, {
    pageSize: 2,
    withDrawing: true,
  });
  assert.equal(readOnly, "on");
  const drawnCharts = drawn.documents.flatMap((d) => d.inventory.charts);
  assert.equal(drawnCharts.length, 5);
  for (const chart of drawnCharts) {
    assert.equal(chart.drawing.attributes.type, chart.type, chart.form);
    assert.equal(typeof chart.drawing.body, "string");
    assert.ok(chart.drawing.body.trim(), `${chart.form} ${chart.type} body`);
  }
  assert.deepEqual(drawnCharts.map((c) => c.form).sort(), [
    "block",
    "inline",
    "inline",
    "inline",
    "story",
  ]);
  const withoutDrawing = structuredClone(drawn.documents);
  for (const d of withoutDrawing)
    for (const c of d.inventory.charts) delete c.drawing;
  assert.deepEqual(withoutDrawing, documents, "otherwise the same inventory");
  assert.deepEqual(drawn.totals, totals);

  const report = formatReport({ documents, totals }, { details: true });
  assert.match(report, /Nothing was written/);
  assert.match(report, /Old charts: 5 \(4 would convert, 1 would not\)/);
  assert.ok(report.includes(inlineDoc.id) && report.includes(story.id));

  assert.deepEqual(await snapshot(), before, "the dry run wrote nothing");
});
