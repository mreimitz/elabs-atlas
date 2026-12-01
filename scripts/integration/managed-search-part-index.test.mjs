import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { CONTENT_RENDERER } from "../../server/managed/source-selection.mjs";
import {
  BACKFILL_LOCK,
  backfillSearchText,
  retrySearchRepair,
  useSearchRetryTimer as setRetryTimer,
  useSearchTextEngine as setSearchEngine,
  useSearchTextLogger as setSearchLogger,
} from "../../server/managed/search-text.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  FRESH_MIGRATION,
  MIGRATION_FILES,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-479 on PostgreSQL (RS-38 contract 1, sections 3 to 7): every write of a
 * search row (create, save, publication, rename) stores its vectors
 * (`head_tsv`: title A, labels B, identifiers C; `tsv`: plus bodies D) and
 * replaces its part rows with exactly the content engine's
 * `searchPartsOfText` of that revision (W1), in diagrams, Markdown documents
 * and stories; the lexicon gets every new word and loses none. Without the
 * engine a save stores no vectors and no part rows and the repair rebuilds
 * them (W2); trash and restore write nothing (W3); deleting a search row
 * deletes its parts. A document with more than 2,000 parts keeps 2,000 rows
 * and a vector under 1 MB, marked truncated. The suite prints the median
 * save of a 20-part diagram with and without the part index and holds the
 * difference to 15 ms (W4). The upgrade: migration 111 marks every row for a
 * rebuild; the start-up step rebuilds them under its advisory lock, in
 * batches, resumably, safely twice at once, logs its progress and records
 * `parts_built_at`; wiping the vectors and parts rebuilds them identically.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const engine = await import("../../.managed/content-engine.mjs");
const loadEngine = () => import("../../.managed/content-engine.mjs");
const opaque = () => randomBytes(32).toString("base64url");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const decode = (bytes) =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
const fixture = (name) =>
  readFileSync(
    new URL(`../../tests/fixtures/search/sources/${name}`, import.meta.url),
    "utf8",
  );

/**
 * A diagram with a root description, elements, a flow and a story step (the
 * corpus's d03, made valid: every endpoint a node, the step with targets).
 */
const LAKEHOUSE = `diagram: "1"
title: Lakehouse on AWS
description: Café lakehouse for the night shift.
nodes:
  - id: salesforce
    title: Salesforce
  - id: s3-landing
    ref: catalog/aws/storage/simple-storage-service
    title: Landing bucket
    description: Raw files arrive here first.
  - id: snow-wh
    title: Snowflake warehouse
    description: Serves the governed marts to the BI layer.
flows:
  - salesforce -> s3-landing: nightly batch load
story:
  steps:
    - id: st-model
      title: Model it in the engine
      targets: [snow-wh]
      text: Model it in the engine before the dashboards read it.
`;
/** A story with two slides (one with speaker notes) and a route. */
const PITCH = fixture("d04.head.md");
/** A Markdown document: a lead and a section with a heading id. */
const HANDBOOK =
  "# Handbook\n\nOpening words before the quietude.\n\n## Escalation Ladder {#s-ladder}\n\nPage the duty manager after quietude restarts.\n";
/** A Markdown document with 2,100 sections of hyphenated and CJK text (about 0.8 MB). */
const HUGE = Array.from(
  { length: 2100 },
  (_, i) =>
    `## Part ${i} {#p-${i}}\n\n${`multi-tenant-gateway-${i} 数据仓库服务-${i} `.repeat(8)}\n`,
).join("\n");
/** A diagram of 20 parts: the root description and 19 elements. */
const TWENTY = (note) =>
  `diagram: "1"\ntitle: Timing\ndescription: Twenty parts ${note}\nnodes:\n${Array.from(
    { length: 19 },
    (_, i) =>
      `  - id: n${i}\n    title: Service ${i}\n    description: Handles step ${i} of the order flow.\n`,
  ).join("")}`;

/**
 * A database (fresh, or migrated with `directory` only) with two employees,
 * a folder they own and the services the search index's writes go through.
 */
async function harness(t, label, directory) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_parts_${label}_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const migrated = await migrateManaged({
    connectionString: url.href,
    ssl: false,
    ...(directory ? { directory } : {}),
  });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  const logged = [];
  setSearchLogger((entry) => logged.push(entry));
  t.after(async () => {
    setSearchEngine(loadEngine);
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
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
  }
  const pat = await employee("Pat"),
    dave = await employee("Dave");
  const settings = {
    store,
    tenantId,
    clock: Date.now,
    administratorEvidence: createGroupAdministratorEvidence({
      tenantId,
      groupObjectId: randomUUID(),
    }),
  };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const content = createContentServices({ ...settings, ...compatibility });
  const review = createReviewServices(settings);
  const deletion = createDeletionServices(settings);
  const desk = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Desk",
        ownerIds: [pat.id, dave.id],
        accessMode: "restricted",
        audit: { actorId: pat.id, action: "fixture", requestId: "r" },
      });
      for (const actor of [pat, dave])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: actor.objectId,
          role: "folder-owner",
        });
      return f;
    },
    { policyMutation: true },
  );

  const row = async (id) =>
    (
      await db.query(
        "SELECT title,kind,head_revision_id,publication_id,version,deleted_at FROM documents WHERE id=$1",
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
  const create = async (title, kind, text) =>
    (
      await content.create({
        actor: pat,
        input: {
          folderId: desk.id,
          title,
          kind,
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value.id;
  /** A first revision written by the repository (a story, or a source no service takes). */
  const createRaw = async (title, kind, text) => {
    const created = await store.transaction((tx) =>
      tx.documents.createWithRevision({
        folderId: desk.id,
        ownerId: pat.id,
        title,
        kind,
        visibility: "shared",
        revision: {
          sourceBytes: Buffer.from(text),
          actorId: pat.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: CONTENT_RENDERER,
        },
        audit: {
          actorId: pat.id,
          action: "search-part-index.fixture",
          requestId: randomUUID(),
        },
      }),
    );
    return created.document?.id ?? created.id;
  };
  const saveArgs = async (id, text) => {
    const d = await row(id);
    return {
      actor: pat,
      input: {
        expectedRevisionId: d.head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary: "Edited in Atlas",
        reviewBasePublicationId: d.publication_id,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    };
  };
  const save = async (id, text) => content.save(await saveArgs(id, text));
  async function publish(documentId) {
    const { head_revision_id: head, publication_id: expectedPublicationId } =
      await row(documentId);
    const proposal = await review.submit({
      actor: pat,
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
  const rename = async (id, title) =>
    content.rename({
      actor: pat,
      documentId: id,
      input: { title },
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });

  /** The stored part rows of a document's source, in order. */
  const partsOf = async (id, source) =>
    (
      await db.query(
        "SELECT ordinal,part_type,part_id,label,body,revision_id FROM document_search_parts WHERE document_id=$1 AND source=$2 ORDER BY ordinal",
        [id, source],
      )
    ).rows;
  /** The search row of a document's source with its vectors as text. */
  const searchRow = async (id, source) =>
    (
      await db.query(
        "SELECT revision_id,extracted,truncated,head_tsv::text AS head,tsv::text AS full,pg_column_size(tsv) AS size FROM document_search_text WHERE document_id=$1 AND source=$2",
        [id, source],
      )
    ).rows[0];
  /** Whether a vector column of the row matches an exact tsquery. */
  const hits = async (id, source, column, query) => {
    if (!["head_tsv", "tsv"].includes(column)) throw Error(column);
    return (
      await db.query(
        `SELECT ${column} @@ $3::tsquery AS hit FROM document_search_text WHERE document_id=$1 AND source=$2`,
        [id, source, query],
      )
    ).rows[0].hit;
  };
  /**
   * W1: the part rows of each of the document's search rows are exactly the
   * engine's parts of the revision that row names, and the row is built.
   */
  async function assertParts(id, label) {
    const d = await row(id);
    const rows = (
      await db.query(
        "SELECT source,revision_id FROM document_search_text WHERE document_id=$1 ORDER BY source",
        [id],
      )
    ).rows;
    assert.ok(rows.length >= 1 && rows.length <= 2, `${label}: rows`);
    for (const r of rows) {
      const text = decode(
        (
          await db.query("SELECT source_bytes FROM revisions WHERE id=$1", [
            r.revision_id,
          ])
        ).rows[0].source_bytes,
      );
      const expected = engine.searchPartsOfText(text, d.kind).map((p) => ({
        ordinal: p.ordinal,
        part_type: p.type,
        part_id: p.id,
        label: p.label,
        body: p.body,
        revision_id: r.revision_id,
      }));
      assert.deepEqual(
        await partsOf(id, r.source),
        expected,
        `${label} ${r.source}: parts`,
      );
      const built = await searchRow(id, r.source);
      assert.equal(built.extracted, true, `${label} ${r.source}: extracted`);
      assert.notEqual(built.full, null, `${label} ${r.source}: tsv`);
      assert.notEqual(built.head, null, `${label} ${r.source}: head_tsv`);
    }
    return rows;
  }
  const lexicon = async (words) =>
    (
      await db.query(
        "SELECT word FROM search_lexicon WHERE word=ANY($1::text[]) ORDER BY word",
        [words],
      )
    ).rows.map((r) => r.word);
  /** Every search row and part row, vectors as text (the rebuild's comparison). */
  const snapshot = async () => ({
    rows: (
      await db.query(
        "SELECT document_id,source,revision_id,publication_id,title_text,body_text,extracted,truncated,head_tsv::text AS head,tsv::text AS full FROM document_search_text ORDER BY 1,2",
      )
    ).rows,
    parts: (
      await db.query(
        "SELECT document_id,source,ordinal,revision_id,part_type,part_id,label,body,tsv::text AS vector FROM document_search_parts ORDER BY 1,2,3",
      )
    ).rows,
  });
  return {
    url,
    store,
    db,
    logged,
    migrated,
    settings,
    compatibility,
    content,
    deletion,
    pat,
    row,
    etagOf,
    create,
    createRaw,
    saveArgs,
    save,
    publish,
    rename,
    partsOf,
    searchRow,
    hits,
    assertParts,
    lexicon,
    snapshot,
  };
}

test("part index and lexicon on PostgreSQL (W1 to W4)", async (t) => {
  const h = await harness(t, "fresh");
  assert.deepEqual(h.migrated, FRESH_MIGRATION);
  const { db, hits } = h;
  // Both text search configurations are built in (stop condition 1).
  assert.deepEqual(
    (
      await db.query(
        "SELECT cfgname FROM pg_ts_config WHERE cfgname IN ('simple','english') ORDER BY 1",
      )
    ).rows.map((r) => r.cfgname),
    ["english", "simple"],
  );

  // W1: create. A diagram (elements, a flow, story steps), a Markdown
  // document and a story: each one's parts are exactly the engine's.
  const lake = await h.create("Lakehouse", "diagram", LAKEHOUSE);
  const book = await h.create("Handbook", "doc", HANDBOOK);
  const pitch = await h.createRaw("Customer pitch", "story", PITCH);
  for (const [id, label] of [
    [lake, "diagram"],
    [book, "doc"],
    [pitch, "story"],
  ])
    await h.assertParts(id, `create ${label}`);
  assert.ok(
    (await h.partsOf(lake, "head")).some((p) => p.part_type === "step"),
  );
  assert.ok(
    (await h.partsOf(pitch, "head")).some((p) => p.part_type === "slide"),
  );
  // The weights: the title A, a label B, an identifier C, a body word D,
  // each as written ('simple') and as an English word form.
  assert.equal(await hits(book, "head", "head_tsv", "'handbook':A"), true);
  assert.equal(await hits(book, "head", "head_tsv", "'ladder':B"), true);
  assert.equal(await hits(book, "head", "head_tsv", "'s-ladder':C"), true);
  assert.equal(await hits(book, "head", "head_tsv", "'quietude'"), false);
  assert.equal(await hits(book, "head", "tsv", "'quietude':D"), true);
  assert.equal(await hits(book, "head", "tsv", "'restart':D"), true);
  assert.equal(await hits(book, "head", "tsv", "'s-ladder':C"), true);
  // A slide's sentence and its speaker note; a story step's text.
  assert.equal(await hits(pitch, "head", "tsv", "'regulators' & 'keys'"), true);
  assert.equal(await hits(pitch, "head", "tsv", "'zurich':D"), true);
  assert.equal(await hits(lake, "head", "tsv", "'dashboards':D"), true);
  // The part rows' own vectors: only the section holds its heading id.
  assert.deepEqual(
    (
      await db.query(
        "SELECT part_type FROM document_search_parts WHERE document_id=$1 AND tsv @@ $2::tsquery",
        [book, "'s-ladder':C"],
      )
    ).rows,
    [{ part_type: "section" }],
  );
  // The lexicon: folded words of 4 to 40 letters.
  assert.deepEqual(await h.lexicon(["quietude", "regulators", "zurich"]), [
    "quietude",
    "regulators",
    "zurich",
  ]);
  assert.equal(
    Number(
      (
        await db.query(
          "SELECT count(*) AS n FROM search_lexicon WHERE length(word) < 4 OR word <> lower(word)",
        )
      ).rows[0].n,
    ),
    0,
  );

  // W1: a save replaces the head's parts; no superseded part stays.
  const oldHead = (await h.row(book)).head_revision_id;
  await h.save(book, HANDBOOK.replace("quietude restarts", "the pager rings"));
  await h.assertParts(book, "save");
  assert.equal(
    Number(
      (
        await db.query(
          "SELECT count(*) AS n FROM document_search_parts WHERE revision_id=$1",
          [oldHead],
        )
      ).rows[0].n,
    ),
    0,
  );
  // The lexicon only grows: a word the document lost ("restarts") stays.
  assert.equal(await hits(book, "head", "tsv", "'restarts'"), false);
  assert.deepEqual(await h.lexicon(["pager", "restarts"]), [
    "pager",
    "restarts",
  ]);

  // W1: a publication has its own parts; a later save changes the head only.
  await h.publish(lake);
  await h.assertParts(lake, "publish");
  const published = {
    row: await h.searchRow(lake, "publication"),
    parts: await h.partsOf(lake, "publication"),
  };
  await h.save(lake, LAKEHOUSE.replace("Landing bucket", "Arrival bucket"));
  await h.assertParts(lake, "save after publish");
  assert.deepEqual(
    {
      row: await h.searchRow(lake, "publication"),
      parts: await h.partsOf(lake, "publication"),
    },
    published,
  );
  assert.ok(
    (await h.partsOf(lake, "head")).some((p) => p.label === "Arrival bucket"),
  );
  assert.ok(published.parts.some((p) => p.label === "Landing bucket"));
  // At most two search rows per document.
  assert.deepEqual(
    (
      await db.query(
        "SELECT document_id FROM document_search_text GROUP BY 1 HAVING count(*) > 2",
      )
    ).rows,
    [],
  );

  // W1: a rename rewrites the head's title in both vectors; parts stay the
  // same, the publication keeps its frozen title.
  const headParts = await h.partsOf(lake, "head");
  await h.rename(lake, "Zephyr Lakehouse");
  assert.equal(await hits(lake, "head", "head_tsv", "'zephyr':A"), true);
  assert.equal(await hits(lake, "head", "tsv", "'zephyr':A"), true);
  assert.equal(await hits(lake, "publication", "tsv", "'zephyr'"), false);
  assert.deepEqual(await h.partsOf(lake, "head"), headParts);
  assert.deepEqual(await h.searchRow(lake, "publication"), published.row);

  // W3: trash and restore from the trash write nothing.
  const before = await h.snapshot();
  const stamps = async () =>
    (
      await db.query(
        "SELECT document_id,source,updated_at FROM document_search_text ORDER BY 1,2",
      )
    ).rows;
  const stamped = await stamps();
  await h.deletion.deleteDocument({
    actor: h.pat,
    documentId: lake,
    ifMatch: await h.etagOf(lake),
    requestId: randomUUID(),
  });
  const tombstone = await h.deletion.deletedDocument({
    actor: h.pat,
    documentId: lake,
  });
  await h.deletion.restoreDeleted({
    actor: h.pat,
    documentId: lake,
    input: {},
    ifMatch: tombstone.etag,
    requestId: randomUUID(),
  });
  assert.deepEqual(await h.snapshot(), before);
  assert.deepEqual(await stamps(), stamped);
  assert.deepEqual(h.logged, []);

  // W2: without the engine a save succeeds with no vectors and no part
  // rows (logged without user text); a rename keeps it unbuilt; the repair
  // rebuilds it and records that the index is built.
  setSearchEngine(() => Promise.reject(new Error("no engine")));
  await h.save(book, HANDBOOK.replace("duty manager", "night lead"));
  let degraded = await h.searchRow(book, "head");
  assert.deepEqual(
    [degraded.extracted, degraded.head, degraded.full, degraded.truncated],
    [false, null, null, false],
  );
  assert.deepEqual(await h.partsOf(book, "head"), []);
  assert.deepEqual(
    h.logged.map((e) => [e.event, e.documentId]),
    [["search-text-degraded", book]],
  );
  await h.rename(book, "Handbook Two");
  degraded = await h.searchRow(book, "head");
  assert.deepEqual([degraded.extracted, degraded.full], [false, null]);
  assert.deepEqual(await h.partsOf(book, "head"), []);
  setSearchEngine(loadEngine);
  assert.equal(
    (await db.query("SELECT parts_built_at FROM search_index_state")).rows[0]
      .parts_built_at,
    null,
  );
  assert.deepEqual(await backfillSearchText(h.store), {
    backfilled: 0,
    repaired: 1,
    done: true,
  });
  await h.assertParts(book, "repaired");
  assert.equal(await hits(book, "head", "head_tsv", "'two':A"), true);
  assert.ok(
    (await db.query("SELECT parts_built_at FROM search_index_state")).rows[0]
      .parts_built_at,
  );

  // Deleting a search row deletes its parts.
  await db.query(
    "DELETE FROM document_search_text WHERE document_id=$1 AND source='head'",
    [pitch],
  );
  assert.deepEqual(await h.partsOf(pitch, "head"), []);

  // More than 2,000 parts, hyphenated and CJK text: 2,000 rows, the rest in
  // the last, the vector under 1 MB, the row truncated.
  const huge = await h.createRaw("Huge", "doc", HUGE);
  const hugeRow = await h.searchRow(huge, "head");
  assert.equal(hugeRow.truncated, true);
  assert.equal(hugeRow.extracted, true);
  assert.ok(hugeRow.size < 1048575, `tsv ${hugeRow.size} bytes`);
  const hugeParts = await h.partsOf(huge, "head");
  assert.equal(hugeParts.length, 2000);
  assert.deepEqual(
    hugeParts.map((p) => p.ordinal),
    Array.from({ length: 2000 }, (_, i) => i),
  );
  t.diagnostic(
    `2,100-section document (${Buffer.byteLength(HUGE)} bytes): tsv ${hugeRow.size} bytes`,
  );

  // W4: the median content.save of a 20-part diagram with the part index
  // and without it (the 044 row only: a second store, used only while the
  // parts table is renamed away, finds the schema before 111 in every
  // transaction). Alternating rounds; only content.save is timed.
  assert.equal(engine.searchPartsOfText(TWENTY("x"), "diagram").length, 20);
  const timed = await h.create("Timing", "diagram", TWENTY("start"));
  const offStore = createPostgresStore({
    connectionString: h.url.href,
    ssl: false,
  });
  const offContent = createContentServices({
    ...h.settings,
    store: offStore,
    ...h.compatibility,
  });
  const samples = { with: [], without: [] };
  const timedSave = async (mode, i) => {
    const args = await h.saveArgs(timed, TWENTY(`${mode} ${i}`));
    const begin = performance.now();
    await (mode === "without" ? offContent : h.content).save(args);
    samples[mode]?.push(performance.now() - begin);
  };
  for (let i = 0; i < 5; i += 1) await timedSave("warm", i);
  try {
    for (let round = 0; round < 4; round += 1) {
      await db.query("ALTER TABLE document_search_parts RENAME TO parts_off");
      try {
        for (let i = 0; i < 10; i += 1)
          await timedSave("without", round * 10 + i);
      } finally {
        await db.query("ALTER TABLE parts_off RENAME TO document_search_parts");
      }
      for (let i = 0; i < 10; i += 1) await timedSave("with", round * 10 + i);
    }
  } finally {
    await offStore.close();
  }
  const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
  const added = median(samples.with) - median(samples.without);
  t.diagnostic(
    `W4 save of a 20-part diagram (content.save, median of 40): ${median(samples.without).toFixed(1)} ms without the part index, ${median(samples.with).toFixed(1)} ms with it, ${added.toFixed(1)} ms added`,
  );
  assert.ok(added <= 15, `W4: ${added.toFixed(1)} ms added`);
  await h.assertParts(timed, "after timing");
});

test("migration 111 rebuilds the index under the lock, resumably, and identically", async (t) => {
  // Found by name, not number: the file is renumbered when branches merge.
  const PARTS_FILE = MIGRATION_FILES.find((f) =>
    f.endsWith("-search-part-index.sql"),
  );
  const position = MIGRATION_FILES.indexOf(PARTS_FILE);
  const BEFORE = MIGRATION_FILES.slice(0, position);
  const prefixDirectory = await mkdtemp(join(tmpdir(), "atlas-parts-"));
  t.after(() => rm(prefixDirectory, { recursive: true, force: true }));
  const migrations = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  for (const file of BEFORE)
    await writeFile(
      join(prefixDirectory, file),
      await readFile(new URL(file, migrations)),
    );
  const h = await harness(t, "upgrade", prefixDirectory);
  assert.deepEqual(h.migrated, prefixMigration(BEFORE));
  const { db } = h;

  // Before 111: the 044 rows only, written by the same services.
  const lake = await h.create("Lakehouse", "diagram", LAKEHOUSE);
  const book = await h.create("Handbook", "doc", HANDBOOK);
  const pitch = await h.createRaw("Customer pitch", "story", PITCH);
  await h.publish(lake);
  await h.save(lake, LAKEHOUSE.replace("Landing bucket", "Arrival bucket"));
  const ids = [lake, book, pitch];
  // As a deployment before 111: its start-up step has run once (the
  // marker that every document has its rows).
  assert.deepEqual(await backfillSearchText(h.store), {
    backfilled: 0,
    repaired: 0,
    done: true,
  });
  h.logged.length = 0;
  assert.equal(
    (await db.query("SELECT to_regclass('public.document_search_parts') AS t"))
      .rows[0].t,
    null,
  );
  const count = async (where) =>
    Number(
      (
        await db.query(
          `SELECT count(*) AS n FROM document_search_text WHERE ${where}`,
        )
      ).rows[0].n,
    );
  assert.equal(await count("true"), 4);
  assert.equal(await count("NOT extracted"), 0);

  // Migration 111: every row without vectors or parts, `extracted` untouched
  // (DG-478's migration 109 test reads it after migrating to the newest).
  assert.deepEqual(
    await migrateManaged({ connectionString: h.url.href, ssl: false }),
    migratedFrom(position),
  );
  assert.equal(await count("tsv IS NULL AND head_tsv IS NULL"), 4);
  assert.equal(await count("NOT extracted"), 0);
  assert.equal(
    Number(
      (await db.query("SELECT count(*) AS n FROM document_search_parts"))
        .rows[0].n,
    ),
    0,
  );

  // Another replica holds the lock: this one stops without writing.
  const holder = new pg.Client({ connectionString: h.url.href });
  await holder.connect();
  await holder.query("SELECT pg_advisory_lock($1)", [BACKFILL_LOCK]);
  assert.deepEqual(await backfillSearchText(h.store, { batch: 1 }), {
    backfilled: 0,
    repaired: 0,
    done: false,
    skipped: "locked",
  });
  await holder.query("SELECT pg_advisory_unlock($1)", [BACKFILL_LOCK]);
  await holder.end();
  assert.equal(await count("tsv IS NULL"), 4);

  // A budget of two batches of one stops part way; progress is logged per
  // batch, counts only.
  assert.deepEqual(
    await backfillSearchText(h.store, { batch: 1, maxBatches: 2 }),
    { backfilled: 0, repaired: 2, done: false, skipped: "budget" },
  );
  assert.equal(await count("tsv IS NULL"), 2);
  assert.deepEqual(
    h.logged.map(({ event, pass, rows, written }) => ({
      event,
      pass,
      rows,
      written,
    })),
    [
      { event: "search-index-rebuild", pass: "repair", rows: 1, written: 1 },
      { event: "search-index-rebuild", pass: "repair", rows: 1, written: 1 },
    ],
  );
  assert.equal(
    (await db.query("SELECT parts_built_at FROM search_index_state")).rows[0]
      .parts_built_at,
    null,
  );

  // Two starts at once: together they rebuild the rest once.
  const both = await Promise.all([
    backfillSearchText(h.store, { batch: 1 }),
    backfillSearchText(h.store, { batch: 1 }),
  ]);
  const last = await backfillSearchText(h.store, { batch: 1 });
  assert.equal(last.done, true);
  assert.equal(
    both[0].repaired + both[1].repaired + last.repaired,
    2,
    JSON.stringify([both, last]),
  );
  assert.equal(await count("NOT extracted OR tsv IS NULL"), 0);
  for (const id of ids) await h.assertParts(id, "rebuilt");
  assert.ok(
    (await db.query("SELECT parts_built_at FROM search_index_state")).rows[0]
      .parts_built_at,
  );
  // The publication keeps its own (published) parts.
  assert.ok(
    (await h.partsOf(lake, "publication")).some(
      (p) => p.label === "Landing bucket",
    ),
  );

  // A built index: the next start changes nothing.
  const built = await h.snapshot();
  assert.deepEqual(await backfillSearchText(h.store), {
    backfilled: 0,
    repaired: 0,
    done: true,
  });
  assert.deepEqual(await h.snapshot(), built);

  // Wiping every vector and part row: the start-up step rebuilds them
  // identically.
  await db.query("UPDATE document_search_text SET head_tsv=NULL,tsv=NULL");
  await db.query("DELETE FROM document_search_parts");
  assert.deepEqual(await backfillSearchText(h.store, { batch: 2 }), {
    backfilled: 0,
    repaired: 4,
    done: true,
  });
  assert.deepEqual(await h.snapshot(), built);
});

test("DG-498: a dry run writes the staged part rows before its constraint check, and a flush past the statement budget stores every part", async (t) => {
  const h = await harness(t, "flush");
  const { db } = h;
  const book = await h.create("Handbook", "doc", HANDBOOK);
  const stored = await h.partsOf(book, "head");
  assert.ok(stored.length > 0);
  const revisionId = (await h.row(book)).head_revision_id;
  // 400 parts of 12,000-character bodies: about 9.6 million characters, past
  // SEARCH_FLUSH_TEXT_MAX, so the flush takes more than one statement.
  const body = "flushed ".repeat(1_500);
  const letters = (n) =>
    Array.from({ length: 4 }, (_, i) =>
      String.fromCharCode(97 + (Math.floor(n / 26 ** i) % 26)),
    ).join("");
  const words = Array.from({ length: 300 }, (_, n) => `dgflush${letters(n)}`);
  const parts = Array.from({ length: 400 }, (_, ordinal) => ({
    ordinal,
    type: "section",
    id: `s${ordinal}`,
    label: `Section ${ordinal}`,
    body,
    foldedLabel: `section ${ordinal}`,
    foldedIdentifiers: `s${ordinal}`,
    foldedBody: body,
  }));
  const write = (tx) =>
    tx.searchText.upsert({
      documentId: book,
      source: "head",
      revisionId,
      publicationId: null,
      titleText: "handbook",
      bodyText: "flushed",
      extracted: true,
      index: {
        title: "handbook",
        labels: "section",
        identifiers: "s",
        bodies: "flushed",
        truncated: false,
        parts,
        words,
      },
    });
  const count = async (q) =>
    Number(
      (
        await q.query(
          "SELECT count(*) AS n FROM document_search_parts WHERE document_id=$1 AND source='head'",
          [book],
        )
      ).rows[0].n,
    );

  // The dry run: the part rows are in the transaction when the deferred
  // constraints fire; the rollback takes them away again.
  const dryRun = new Error("dry run");
  let inside = null;
  await assert.rejects(
    h.store.transaction(async (tx) => {
      await write(tx);
      await tx.checkDeferredConstraints();
      inside = await count(tx);
      throw dryRun;
    }),
    (error) => error.cause === dryRun,
  );
  assert.equal(
    inside,
    400,
    "the staged part rows were written before the check",
  );
  assert.deepEqual(await h.partsOf(book, "head"), stored);
  assert.deepEqual(await h.lexicon(words.slice(0, 3)), []);

  // The save: every part once, in order, and every word.
  await h.store.transaction(async (tx) => {
    await write(tx);
  });
  const saved = await h.partsOf(book, "head");
  assert.deepEqual(
    saved.map((p) => p.ordinal),
    Array.from({ length: 400 }, (_, i) => i),
  );
  assert.ok(
    saved.every((p) => p.body === body && p.revision_id === revisionId),
  );
  assert.deepEqual(await h.lexicon(words), words.toSorted());
  assert.equal(await count(db), 400);
});

test("DG-501: a row stored without the engine is rebuilt by the retry after its commit, without a restart; a row a later save rebuilt is left alone", async (t) => {
  const h = await harness(t, "retry");
  const timers = [];
  setRetryTimer((run, ms) => timers.push({ run, ms }));
  t.after(() => {
    setRetryTimer((run, ms) => setTimeout(run, ms).unref?.());
    setSearchEngine(loadEngine);
  });
  const log = [];
  const retry = retrySearchRepair(h.store, { log: (e) => log.push(e) });
  t.after(() => retry.stop());
  const book = await h.create("Handbook", "doc", HANDBOOK);
  // A built write asks for nothing.
  assert.equal(timers.length, 0);

  // Without the engine the save stores the row unbuilt and, once it has
  // committed, asks for one pass; the pass after the engine is back
  // rebuilds the row and the document is found again.
  setSearchEngine(() => Promise.reject(new Error("no engine")));
  await h.save(book, HANDBOOK.replace("duty manager", "night lead"));
  const unbuilt = await h.searchRow(book, "head");
  assert.deepEqual([unbuilt.extracted, unbuilt.full], [false, null]);
  assert.equal(await h.hits(book, "head", "tsv", "'night' & 'lead'"), null);
  assert.equal(timers.length, 1);
  setSearchEngine(loadEngine);
  await timers[0].run();
  await h.assertParts(book, "retried");
  assert.equal(await h.hits(book, "head", "tsv", "'night' & 'lead'"), true);
  assert.deepEqual(log, [
    {
      level: "info",
      event: "search-index-retry",
      backfilled: 0,
      repaired: 1,
      done: true,
    },
  ]);

  // A save without the engine, then a save with it before the pass runs:
  // the pass finds nothing to rebuild and leaves the newer row as it is.
  setSearchEngine(() => Promise.reject(new Error("no engine")));
  await h.save(book, HANDBOOK.replace("duty manager", "shift lead"));
  assert.equal(timers.length, 2);
  setSearchEngine(loadEngine);
  await h.save(book, HANDBOOK.replace("duty manager", "floor lead"));
  const newer = await h.snapshot();
  await timers[1].run();
  assert.deepEqual(await h.snapshot(), newer);
  assert.equal(await h.hits(book, "head", "tsv", "'floor' & 'lead'"), true);
  assert.deepEqual(log.at(-1), {
    level: "info",
    event: "search-index-retry",
    backfilled: 0,
    repaired: 0,
    done: true,
  });
});
