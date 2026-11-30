import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createDeletionServices } from "../../server/managed/deletion-services.mjs";
import { createHistoryServices } from "../../server/managed/history-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import {
  BACKFILL_LOCK,
  backfillSearchText,
  useSearchTextEngine,
  useSearchTextLogger,
} from "../../server/managed/search-text.mjs";
import { aggregateEtag } from "../../server/managed/preconditions.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  FRESH_MIGRATION,
  MIGRATION_FILES,
  migratedFrom,
  prefixMigration,
} from "./migration-expectations.mjs";
import { findStarterContent, noPackContent } from "./helpers/active-pack.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

/**
 * DG-245 on PostgreSQL: the search index (`document_search_text`, migration
 * 044) holds at most two rows per document, a 'head' row and, once
 * published, a 'publication' row, written in the transaction that creates,
 * saves, autosaves, restores a revision, publishes, republishes or renames;
 * trash and restore from the trash write nothing. Every row's text matches
 * a query word exactly when `matchDocumentText` (the matcher the search uses
 * today) matches it, for diagrams and Markdown documents, accent-folded and
 * inside a word. A save without the engine still succeeds with a degraded
 * row the backfill repairs. The backfill fills documents that predate the
 * index once, in batches, resumably and under its advisory lock; a second
 * run changes nothing. With a few thousand rows `ILIKE '%warehouse%'` uses
 * the trigram index. The suite prints the save time with and without the
 * index.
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

const S3 = "catalog/aws/storage/simple-storage-service";
const diagram = (description, boxes) =>
  `diagram: "1"\ntitle: Shop\ndescription: ${description}\nnodes:\n${boxes
    .map(
      ([id, title, extra = ""]) =>
        `  - id: ${id}\n    title: ${title}\n${extra}`,
    )
    .join("")}`;
const LAKE = diagram("Café Lakehouse for the night shift", [
  ["wh", "Data Warehouse", `    ref: ${S3}\n`],
  ["etl", "Nightly Löader", "    description: Moves rows\n"],
]);
const MARKDOWN = "# Runbook\n\nThe warehouse restarts at night. Ünïcode.\n";
/** DG-331: a Markdown document with a heading and its id, body under it. */
const HANDBOOK =
  "# Handbook\n\n## Escalation Ladder {#s-ladder}\n\nPage the duty manager after quietude.\n";
/** Queries the index must answer exactly as the matcher. */
const QUERIES = [
  "cafe",
  "CAFÉ",
  "rehou",
  "warehouse",
  "lakehouse night",
  "loader",
  "löader",
  "simple-storage",
  "wh",
  "etl moves",
  "runbook",
  "restarts",
  "unicode",
  "ops",
  "kiosk",
  "renamed",
  "absent-word",
  "shop",
  // DG-331: a Markdown heading, its id and its body.
  "escalation",
  "ladder",
  "s-ladder",
  "quietude",
  "duty manager",
];

test("search index on PostgreSQL", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_search_${randomUUID().replaceAll("-", "")}`;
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
  const logged = [];
  useSearchTextLogger((entry) => logged.push(entry));
  t.after(async () => {
    useSearchTextEngine(loadEngine);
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
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: randomUUID(),
  });
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
  const compatibility = {
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  };
  const content = createContentServices({ ...settings, ...compatibility });
  const review = createReviewServices(settings);
  const deletion = createDeletionServices(settings);
  const history = createHistoryServices({
    ...settings,
    ...compatibility,
    contentServices: content,
  });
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
    ).value;
  const save = async (id, text, summary = "Save") =>
    content.save({
      actor: pat,
      input: {
        expectedRevisionId: (await row(id)).head_revision_id,
        yaml: text,
        schemaVersion: "1",
        summary,
        reviewBasePublicationId: (await row(id)).publication_id,
      },
      documentId: id,
      ifMatch: await etagOf(id),
      requestId: randomUUID(),
    });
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
  const rowsOf = (ids) => store.read((tx) => tx.searchText.rowsFor(ids));

  /**
   * The rows of `id` are exactly the expected ones, and each row's text is
   * what the matcher matches: the title and source the search shows today
   * (the document's title and head; the frozen display title and the
   * current publication's revision), folded by the engine, and every query
   * found in the row exactly when matchDocumentText finds it.
   */
  async function assertIndexed(id, label) {
    const d = await row(id);
    const rows = await rowsOf([id]);
    const expected = [
      { source: "head", revisionId: d.head_revision_id, publicationId: null },
    ];
    if (d.publication_id) {
      const p = (
        await db.query("SELECT revision_id FROM publications WHERE id=$1", [
          d.publication_id,
        ])
      ).rows[0];
      expected.push({
        source: "publication",
        revisionId: p.revision_id,
        publicationId: d.publication_id,
      });
    }
    assert.deepEqual(
      rows.map(({ source, revisionId, publicationId }) => ({
        source,
        revisionId,
        publicationId,
      })),
      expected,
      `${label}: rows`,
    );
    for (const r of rows) {
      const source = decode(
        (
          await db.query("SELECT source_bytes FROM revisions WHERE id=$1", [
            r.revisionId,
          ])
        ).rows[0].source_bytes,
      );
      let title = d.title;
      if (r.source === "publication") {
        const m = (
          await db.query(
            "SELECT status,title FROM publication_display_metadata WHERE publication_id=$1",
            [r.publicationId],
          )
        ).rows[0];
        title = m?.status === "recorded" ? m.title : "Published document";
      }
      assert.equal(r.extracted, true, `${label} ${r.source}: extracted`);
      assert.equal(r.titleText, engine.normalizeText(title));
      // DG-331: the text of the document's kind (a `doc` as Markdown).
      assert.equal(r.bodyText, engine.searchIndexText(source, d.kind));
      assert.equal(r.searchText, `${r.titleText}\n${r.bodyText}`);
      for (const query of QUERIES) {
        const matcher =
          engine.matchDocumentText({
            title,
            text: source,
            query,
            kind: d.kind,
          }) !== null;
        const index = engine
          .queryWords(query)
          .every((word) => r.searchText.includes(word));
        assert.equal(index, matcher, `${label} ${r.source}: "${query}"`);
      }
    }
    return rows;
  }
  const count = async () =>
    Number(
      (await db.query("SELECT count(*) AS n FROM document_search_text")).rows[0]
        .n,
    );

  // Create: one head row, folded by the engine.
  const lake = await create("Kiosk Ops", "diagram", LAKE);
  let rows = await assertIndexed(lake.id, "create");
  assert.equal(rows.length, 1);
  assert.match(rows[0].searchText, /cafe lakehouse/);
  assert.equal(rows[0].titleText, "kiosk ops");
  // A Markdown document: indexed exactly as the matcher reads it (DG-331:
  // as Markdown, by its headings, heading ids and body).
  const book = await create("Runbook", "doc", MARKDOWN);
  await assertIndexed(book.id, "markdown");

  // Save and autosave ×5: the head row follows; still one row.
  await save(lake.id, LAKE.replace("Warehouse", "Warehouse Two"), "Grow");
  await assertIndexed(lake.id, "save");
  for (let i = 0; i < 5; i += 1) {
    await save(
      lake.id,
      LAKE.replace("Moves rows", `Moves rows ${i}`),
      "Edited in Atlas",
    );
    await assertIndexed(lake.id, `autosave ${i}`);
  }
  await save(book.id, MARKDOWN.replace("night", "noon"));
  await assertIndexed(book.id, "markdown save");
  assert.equal(await count(), 2);

  // Publish: a publication row next to the head row.
  const firstPublication = await publish(lake.id);
  rows = await assertIndexed(lake.id, "publish");
  assert.equal(rows.length, 2);
  assert.equal(rows[1].publicationId, firstPublication);

  // A save after publishing changes the head row only.
  const published = rows[1];
  await save(lake.id, diagram("Plain", [["x", "Only"]]), "Shrink");
  rows = await assertIndexed(lake.id, "save after publish");
  assert.deepEqual(rows[1], published);
  assert.doesNotMatch(rows[0].searchText, /warehouse/);
  assert.match(rows[1].searchText, /warehouse/);

  // Republish: the publication row is replaced, never added.
  const secondPublication = await publish(lake.id);
  assert.notEqual(secondPublication, firstPublication);
  rows = await assertIndexed(lake.id, "republish");
  assert.equal(rows.length, 2);
  assert.doesNotMatch(rows[1].searchText, /warehouse/);

  // Rename: the head row's title; the publication keeps its frozen title.
  await rename(lake.id, "Renamed Café");
  rows = await assertIndexed(lake.id, "rename");
  assert.equal(rows[0].titleText, "renamed cafe");
  assert.deepEqual(rows[1], (await rowsOf([lake.id]))[1]);
  assert.equal(rows[1].titleText, published.titleText);

  // A restored revision becomes the head: its text is indexed.
  const original = (
    await db.query(
      "SELECT id FROM revisions WHERE document_id=$1 ORDER BY created_at,id LIMIT 1",
      [lake.id],
    )
  ).rows[0].id;
  await history.restore({
    actor: pat,
    documentId: lake.id,
    input: {
      revisionId: original,
      expectedRevisionId: (await row(lake.id)).head_revision_id,
      summary: "Back",
    },
    ifMatch: await etagOf(lake.id),
    requestId: randomUUID(),
  });
  rows = await assertIndexed(lake.id, "restore revision");
  assert.match(rows[0].searchText, /warehouse/);

  // Trash and restore from the trash write nothing.
  const before = (
    await db.query(
      "SELECT document_id,source,updated_at FROM document_search_text ORDER BY 1,2",
    )
  ).rows;
  await deletion.deleteDocument({
    actor: pat,
    documentId: lake.id,
    ifMatch: await etagOf(lake.id),
    requestId: randomUUID(),
  });
  assert.ok((await row(lake.id)).deleted_at);
  assert.equal((await rowsOf([lake.id])).length, 2);
  const tombstone = await deletion.deletedDocument({
    actor: pat,
    documentId: lake.id,
  });
  await deletion.restoreDeleted({
    actor: pat,
    documentId: lake.id,
    input: {},
    ifMatch: tombstone.etag,
    requestId: randomUUID(),
  });
  assert.equal((await row(lake.id)).deleted_at, null);
  assert.deepEqual(
    (
      await db.query(
        "SELECT document_id,source,updated_at FROM document_search_text ORDER BY 1,2",
      )
    ).rows,
    before,
  );
  await assertIndexed(lake.id, "after trash and restore");
  assert.equal(await count(), 3);
  assert.deepEqual(logged, []);

  // Without the engine a save still succeeds: a degraded row (title only,
  // unextracted) that the backfill repairs.
  useSearchTextEngine(() => Promise.reject(new Error("no engine")));
  await save(book.id, MARKDOWN.replace("restarts", "reboots"));
  let [degraded] = await rowsOf([book.id]);
  assert.deepEqual(
    [degraded.extracted, degraded.titleText, degraded.bodyText],
    [false, "runbook", ""],
  );
  assert.equal(logged.length, 1);
  assert.equal(logged[0].event, "search-text-degraded");
  assert.equal(logged[0].documentId, book.id);
  // A rename without the engine keeps the row unextracted.
  await rename(book.id, "Runbook Two");
  [degraded] = await rowsOf([book.id]);
  assert.deepEqual(
    [degraded.extracted, degraded.titleText],
    [false, "runbook two"],
  );
  useSearchTextEngine(loadEngine);
  // The marker is already set (a fresh database has nothing to backfill):
  // only the repair runs.
  assert.deepEqual(await backfillSearchText(store), {
    backfilled: 0,
    repaired: 1,
    done: true,
  });
  await assertIndexed(book.id, "repaired");

  // Backfill: documents that predate the index (rows removed, marker
  // cleared) get their rows once, in batches, resumably.
  const extra = [];
  for (let i = 0; i < 5; i += 1)
    extra.push(
      (
        await create(
          `Extra ${i}`,
          "diagram",
          diagram(`Spare ${i}`, [["n", `Node ${i}`]]),
        )
      ).id,
    );
  await publish(extra[0]);
  const all = [lake.id, book.id, ...extra];
  const snapshot = async () =>
    (
      await db.query(
        "SELECT document_id,source,revision_id,publication_id,title_text,body_text,extracted FROM document_search_text ORDER BY 1,2",
      )
    ).rows;
  const indexed = await snapshot();
  assert.equal(indexed.length, all.length + 2);
  await db.query("DELETE FROM document_search_text");
  await db.query("UPDATE search_index_state SET backfilled_at=NULL");
  // Another replica holds the lock: this one stops without writing.
  const holder = new pg.Client({ connectionString: url.href });
  await holder.connect();
  await holder.query("SELECT pg_advisory_lock($1)", [BACKFILL_LOCK]);
  assert.deepEqual(await backfillSearchText(store, { batch: 2 }), {
    backfilled: 0,
    repaired: 0,
    done: false,
    skipped: "locked",
  });
  await holder.query("SELECT pg_advisory_unlock($1)", [BACKFILL_LOCK]);
  await holder.end();
  // A budget of two batches stops part way; the next run resumes.
  const partial = await backfillSearchText(store, { batch: 2, maxBatches: 2 });
  assert.equal(partial.done, false);
  assert.equal(partial.skipped, "budget");
  assert.ok(partial.backfilled > 0 && partial.backfilled < indexed.length);
  const rest = await backfillSearchText(store, { batch: 2 });
  assert.equal(rest.done, true);
  assert.equal(partial.backfilled + rest.backfilled, indexed.length);
  assert.deepEqual(await snapshot(), indexed);
  assert.ok(
    (await db.query("SELECT backfilled_at FROM search_index_state")).rows[0]
      .backfilled_at,
  );
  for (const id of all) await assertIndexed(id, "backfilled");
  // A second run changes nothing.
  const stamps = (
    await db.query(
      "SELECT document_id,source,updated_at FROM document_search_text ORDER BY 1,2",
    )
  ).rows;
  assert.deepEqual(await backfillSearchText(store), {
    backfilled: 0,
    repaired: 0,
    done: true,
  });
  assert.deepEqual(
    (
      await db.query(
        "SELECT document_id,source,updated_at FROM document_search_text ORDER BY 1,2",
      )
    ).rows,
    stamps,
  );

  // DG-331 (Index): a Markdown document with a heading is found by the
  // search by a body word and by a heading word, through the index (the
  // backfill marker is set, so the candidates come from document_search_text).
  const searchReads = createManagedReadServices({
    store,
    tenantId,
    loadEngine,
  });
  const found = async (query, extra = {}) =>
    searchReads.search({
      actor: pat,
      query,
      position: null,
      limit: 20,
      ...extra,
    });
  const handbook = await create("Handbook", "doc", HANDBOOK);
  await assertIndexed(handbook.id, "markdown heading");
  const [handbookRow] = await rowsOf([handbook.id]);
  assert.ok(handbookRow.bodyText.split("\n").includes("escalation ladder"));
  assert.ok(handbookRow.bodyText.split("\n").includes("s-ladder"));
  for (const query of ["quietude", "escalation", "Ladder", "duty manager"]) {
    const page = await found(query);
    assert.equal(page.indexed, true, query);
    const hit = page.items.find((item) => item.id === handbook.id);
    assert.ok(hit, `"${query}" finds the Markdown document`);
    assert.equal(hit.titleMatch, false, query);
  }
  const headingHit = (await found("escalation")).items.find(
    (item) => item.id === handbook.id,
  );
  assert.deepEqual(
    headingHit.matches.map((m) => [m.field, m.text]),
    [["boxTitle", "Escalation Ladder"]],
  );
  const bodyHit = (await found("quietude")).items.find(
    (item) => item.id === handbook.id,
  );
  assert.deepEqual(
    bodyHit.matches.map((m) => m.field),
    ["description"],
  );

  // DG-331 (Query): `kinds` is part of the candidate query, so a search
  // for other kinds never reads the Markdown document at all.
  const listed = [];
  // The search's own reads, watched: every candidate row it lists.
  const watching = createManagedReadServices({
    store: {
      ...store,
      read: (fn) =>
        store.read(async (tx) => {
          // A scan reads its candidates through withMetadataBudget's reads.
          const models = tx.readModels;
          const own = models.withMetadataBudget;
          models.withMetadataBudget = (...budget) => {
            const reads = own.apply(models, budget);
            const list = reads.documents.listCandidates;
            return {
              ...reads,
              documents: {
                ...reads.documents,
                listCandidates: async (input) => {
                  const page = await list.call(reads.documents, input);
                  listed.push(...page.items.map((r) => r.id));
                  return page;
                },
              },
            };
          };
          try {
            return await fn(tx);
          } finally {
            models.withMetadataBudget = own;
          }
        }),
    },
    tenantId,
    loadEngine,
  });
  const diagramsOnly = await watching.search({
    actor: pat,
    query: "quietude",
    position: null,
    limit: 20,
    kinds: ["diagram", "component"],
  });
  assert.equal(
    diagramsOnly.items.some((item) => item.id === handbook.id),
    false,
  );
  assert.equal(listed.includes(handbook.id), false, "never a candidate");
  // The watch sees candidates: without kinds the Markdown document is one.
  await watching.search({
    actor: pat,
    query: "quietude",
    position: null,
    limit: 20,
  });
  assert.ok(listed.includes(handbook.id), "a candidate without kinds");
  assert.ok(
    (await found("quietude", { kinds: ["doc"] })).items.some(
      (item) => item.id === handbook.id,
    ),
  );
  for (const kinds of [[], ["doc", "doc"], ["Doc"], "doc"])
    await assert.rejects(() => found("quietude", { kinds }));

  // DG-331 (find): `withinFolderId` keeps the documents of a folder's tree
  // in the candidate query, `folderPaths` names each hit's visible folder,
  // `withoutTitleHits` is the second pass after `titleOnly`, and
  // `withoutComments` skips the comment search.
  // As Desk: an owner's grant row beside ownerIds (without it the policy
  // fails closed on the folder).
  const inner = await store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: "Inner",
        parentId: desk.id,
        ownerIds: [pat.id],
        accessMode: "inherited",
        audit: { actorId: pat.id, action: "fixture", requestId: "r" },
      });
      await tx.grants.add({
        folderId: f.id,
        tenantId,
        principalType: "user",
        objectId: pat.objectId,
        role: "folder-owner",
      });
      return f;
    },
    { policyMutation: true },
  );
  const innerDoc = (
    await content.create({
      actor: pat,
      input: {
        folderId: inner.id,
        title: "Quietude inner notes",
        kind: "doc",
        yaml: "# Inner\n\nquietude below the desk\n",
        schemaVersion: "1",
        dependencySelections: [],
      },
      requestId: randomUUID(),
    })
  ).value;
  await assertIndexed(innerDoc.id, "inner folder document");
  const ids = (page) => page.items.map((item) => item.id).sort();
  assert.deepEqual(
    ids(await found("quietude", { withinFolderId: desk.id })),
    [handbook.id, innerDoc.id].sort(),
    "a folder takes the folders below it",
  );
  assert.deepEqual(
    ids(await found("quietude", { withinFolderId: inner.id })),
    [innerDoc.id],
    "a subfolder leaves its parent's documents out",
  );
  assert.deepEqual(
    ids(await found("quietude", { withinFolderId: randomUUID() })),
    [],
  );
  for (const withinFolderId of ["x", 7])
    await assert.rejects(() => found("quietude", { withinFolderId }));
  const withPaths = await found("quietude", { folderPaths: true });
  assert.deepEqual(withPaths.folderPaths, {
    [desk.id]: "Desk",
    [inner.id]: "Desk/Inner",
  });
  assert.equal(Object.hasOwn(await found("quietude"), "folderPaths"), false);
  // The title pass and the second pass split the hits exactly.
  const titleHits = ids(await found("quietude", { titleOnly: true }));
  const bodyHits = ids(await found("quietude", { withoutTitleHits: true }));
  assert.deepEqual(titleHits, [innerDoc.id]);
  assert.ok(bodyHits.includes(handbook.id));
  assert.equal(bodyHits.includes(innerDoc.id), false);
  assert.deepEqual(
    [...titleHits, ...bodyHits].sort(),
    ids(await found("quietude")),
  );
  assert.deepEqual(
    ids(await found("quietude", { withoutComments: true })),
    ids(await found("quietude")),
  );
  for (const extra of [
    { titleOnly: true, withoutTitleHits: true },
    { withoutTitleHits: false },
    { withoutComments: "yes" },
    { folderPaths: false },
    // DG-331: excludeIds only with the second pass, 1 to 20 distinct IDs.
    { excludeIds: [handbook.id] },
    { withoutTitleHits: true, excludeIds: [] },
    { withoutTitleHits: true, excludeIds: [handbook.id, handbook.id] },
    { withoutTitleHits: true, excludeIds: ["x"] },
    {
      withoutTitleHits: true,
      excludeIds: Array.from({ length: 21 }, () => randomUUID()),
    },
  ])
    await assert.rejects(() => found("quietude", extra), JSON.stringify(extra));
  // DG-331: excludeIds leaves those documents out in the candidate query
  // itself: the handbook is a body hit, which no title filter drops.
  assert.deepEqual(
    ids(
      await found("quietude", {
        withoutTitleHits: true,
        excludeIds: [handbook.id],
      }),
    ).includes(handbook.id),
    false,
  );

  // DG-331 (Index): migration 085 marks every existing Markdown row for a
  // rebuild. A row as the old server wrote it (title only, extracted) ...
  await db.query(
    "UPDATE document_search_text SET body_text='',extracted=true WHERE document_id=$1",
    [handbook.id],
  );
  assert.equal(
    (await found("quietude")).items.some((item) => item.id === handbook.id),
    false,
    "an old title-only row hides the body",
  );
  // ... becomes unextracted (a diagram's row is left alone) ...
  const migration085 = readFileSync(
    new URL(
      "../../server/managed/migrations/085-markdown-search-text.sql",
      import.meta.url,
    ),
    "utf8",
  );
  await db.query(migration085);
  assert.equal((await rowsOf([handbook.id]))[0].extracted, false);
  assert.equal((await rowsOf([lake.id]))[0].extracted, true);
  // ... is a candidate at once, so the search finds it by its body ...
  assert.ok(
    (await found("quietude")).items.some((item) => item.id === handbook.id),
    "an unextracted Markdown row is matched on its full text",
  );
  // ... and the startup step rebuilds it only under the backfill's lock.
  const lockHolder = new pg.Client({ connectionString: url.href });
  await lockHolder.connect();
  await lockHolder.query("SELECT pg_advisory_lock($1)", [BACKFILL_LOCK]);
  assert.deepEqual(await backfillSearchText(store), {
    backfilled: 0,
    repaired: 0,
    done: false,
    skipped: "locked",
  });
  assert.equal((await rowsOf([handbook.id]))[0].extracted, false);
  await lockHolder.query("SELECT pg_advisory_unlock($1)", [BACKFILL_LOCK]);
  await lockHolder.end();
  // Every Markdown row: handbook, book and the find block's inner document.
  assert.deepEqual(await backfillSearchText(store), {
    backfilled: 0,
    repaired: 3,
    done: true,
  });
  await assertIndexed(handbook.id, "rebuilt after migration 085");
  await assertIndexed(book.id, "rebuilt after migration 085");
  await assertIndexed(innerDoc.id, "rebuilt after migration 085");

  // DG-331: the find's two passes leave out the title hits by the IDs returned:
  // a reader whose readable (published) title lacks the word finds the
  // document in the second pass although its head title holds it, and its
  // author finds it once, in the title pass.
  const rita = await employee("Rita");
  await store.transaction(
    (tx) =>
      tx.grants.add({
        folderId: desk.id,
        tenantId,
        principalType: "user",
        objectId: rita.objectId,
        role: "reader",
      }),
    { policyMutation: true },
  );
  const renamed = await create(
    "Router plan",
    "doc",
    "# Router\n\nzephyr links every site\n",
  );
  await publish(renamed.id);
  await rename(renamed.id, "Zephyr plan");
  await assertIndexed(renamed.id, "published, then renamed");
  const passes = async (actor) => {
    const search = (extra) =>
      searchReads.search({
        actor,
        query: "zephyr",
        position: null,
        limit: 20,
        ...extra,
      });
    const title = ids(await search({ titleOnly: true }));
    const body = ids(
      await search({
        withoutTitleHits: true,
        ...(title.length ? { excludeIds: title } : {}),
      }),
    );
    return { title, body };
  };
  assert.deepEqual(await passes(rita), { title: [], body: [renamed.id] });
  assert.deepEqual(await passes(pat), { title: [renamed.id], body: [] });

  // The planner uses the trigram index once the table holds a few thousand
  // rows. Synthetic rows the size of a small diagram's text (40 boxes,
  // about 800 characters; foreign keys skipped for this session only), with
  // "warehouse" in a few of them.
  const filler = [
    "orders",
    "billing",
    "kafka",
    "gateway",
    "ledger",
    "cache",
    "router",
    "payments",
    "identity",
    "metrics",
  ];
  await db.query("BEGIN");
  await db.query("SET LOCAL session_replication_role = replica");
  await db.query(
    `INSERT INTO document_search_text(document_id,source,revision_id,title_text,body_text,extracted)
     SELECT gen_random_uuid(),'head',gen_random_uuid(),'diagram '||g,
            (CASE WHEN g % 500 = 0 THEN E'data warehouse\n' ELSE '' END) ||
            (SELECT string_agg(($1::text[])[1+(g*7+k)%10]||' node'||g||'-'||k, E'\n') FROM generate_series(1,40) k),
            true
     FROM generate_series(1,4000) g`,
    [filler],
  );
  await db.query("COMMIT");
  // ANALYZE only, no VACUUM: the index has no pending list (fastupdate
  // off), so the planner needs nothing autovacuum would do.
  await db.query("ANALYZE document_search_text");
  const plan = async (sql) =>
    (await db.query(`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) ${sql}`)).rows
      .map((r) => r["QUERY PLAN"])
      .join("\n");
  const ilike = await plan(
    "SELECT document_id FROM document_search_text WHERE search_text ILIKE '%warehouse%'",
  );
  const like = await plan(
    "SELECT document_id FROM document_search_text WHERE search_text LIKE '%warehouse%' AND search_text LIKE '%data%'",
  );
  t.diagnostic(`EXPLAIN ILIKE (${await count()} rows):\n${ilike}`);
  t.diagnostic(`EXPLAIN LIKE AND LIKE:\n${like}`);
  assert.match(ilike, /Bitmap Index Scan on document_search_text_trgm/);
  assert.match(like, /Bitmap Index Scan on document_search_text_trgm/);
  await db.query(
    "DELETE FROM document_search_text WHERE NOT (document_id = ANY($1::uuid[]))",
    [all],
  );

  // Save time with and without the index: the hook is a no-op while the
  // table is renamed away. DG-337: a store keeps the complete schema once a
  // probe finds every table (repositories/common.mjs, historySchema), so the
  // "without" rounds save through a second store that only ever runs while
  // the table is away: its probe never finds the schema complete, so it
  // probes in every transaction and sees the index missing. Alternating
  // rounds; only content.save is timed; medians.
  const offStore = createPostgresStore({
    connectionString: url.href,
    ssl: false,
  });
  const offContent = createContentServices({
    ...settings,
    store: offStore,
    ...compatibility,
  });
  const samples = { with: [], without: [] };
  const timedSave = async (mode, i) => {
    const d = await row(lake.id);
    const args = {
      actor: pat,
      input: {
        expectedRevisionId: d.head_revision_id,
        yaml: LAKE.replace("Moves rows", `Timed ${mode} ${i}`),
        schemaVersion: "1",
        summary: "Edited in Atlas",
        reviewBasePublicationId: d.publication_id,
      },
      documentId: lake.id,
      ifMatch: await etagOf(lake.id),
      requestId: randomUUID(),
    };
    const begin = performance.now();
    await (mode === "without" ? offContent : content).save(args);
    samples[mode]?.push(performance.now() - begin);
  };
  for (let i = 0; i < 5; i += 1) await timedSave("warm", i);
  try {
    for (let round = 0; round < 4; round += 1) {
      await db.query("ALTER TABLE document_search_text RENAME TO search_off");
      for (let i = 0; i < 10; i += 1)
        await timedSave("without", round * 10 + i);
      await db.query("ALTER TABLE search_off RENAME TO document_search_text");
      for (let i = 0; i < 10; i += 1) await timedSave("with", round * 10 + i);
    }
  } finally {
    await offStore.close();
  }
  const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
  t.diagnostic(
    `save (content.save, median of 40): ${median(samples.without).toFixed(1)} ms without the index, ${median(samples.with).toFixed(1)} ms with it`,
  );
  await assertIndexed(lake.id, "after timing");
});

// DG-478: the `corporate` story template the migration 109 story names (the active pack's
// starter template; null when the pack seeds none, and the case skips).
const CORPORATE_TEMPLATE = findStarterContent(
  "templates/corporate.story-template.yaml",
);
/** DG-478: one word each, found only where the old index text never looked. */
const REBUILT = {
  slide: "zephyrslidebody",
  notes: "quillspeakernote",
  flow: "narwhalrelay",
  caption: "kestrelfogcaption",
};

test("DG-478: migration 109 makes existing search rows rebuild with slide, flow-label and image text", async (t) => {
  if (!CORPORATE_TEMPLATE)
    return t.skip(noPackContent("story template `corporate`"));
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_search_109_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const prefixDirectory = await mkdtemp(join(tmpdir(), "atlas-search-109-"));
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(prefixDirectory, { recursive: true, force: true });
  });

  // The database stops at schema 108, before 109, through the real runner.
  const migrationsDirectory = new URL(
    "../../server/managed/migrations/",
    import.meta.url,
  );
  const position = MIGRATION_FILES.indexOf(
    "109-search-text-stories-flows-images.sql",
  );
  assert.equal(position, 108);
  const BEFORE = MIGRATION_FILES.slice(0, position);
  for (const file of BEFORE)
    await writeFile(
      join(prefixDirectory, file),
      await readFile(new URL(file, migrationsDirectory)),
    );
  assert.deepEqual(
    await migrateManaged({
      connectionString: url.href,
      ssl: false,
      directory: prefixDirectory,
    }),
    prefixMigration(BEFORE),
  );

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
  const content = createContentServices({
    ...settings,
    contentCompatibility: createContentCompatibility(),
    catalogCompatibility: createCatalogCompatibility(),
  });
  const review = createReviewServices(settings);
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
  const create = async (title, kind, yaml) =>
    (
      await (kind === "story"
        ? content.createStory({
            actor: pat,
            input: { folderId: desk.id, title, yaml },
            requestId: randomUUID(),
          })
        : content.create({
            actor: pat,
            input: {
              folderId: desk.id,
              title,
              kind,
              yaml,
              schemaVersion: "1",
              dependencySelections: [],
            },
            requestId: randomUUID(),
          }))
    ).value;

  // The story names the published `corporate` template (Dave approves Pat's).
  const template = (
    await content.createTemplate({
      actor: pat,
      folderId: desk.id,
      title: "Corporate",
      manifest: readFileSync(CORPORATE_TEMPLATE, "utf8"),
      requestId: randomUUID(),
    })
  ).value;
  const templateHead = (
    await db.query("SELECT head_revision_id FROM documents WHERE id=$1", [
      template.id,
    ])
  ).rows[0].head_revision_id;
  const proposal = await review.submit({
    actor: pat,
    input: {
      targetDocumentId: template.id,
      submittedDocumentId: template.id,
      submittedRevisionId: templateHead,
      expectedPublicationId: null,
      summary: "Share it.",
    },
    requestId: randomUUID(),
  });
  await review.approve({
    actor: dave,
    proposalId: proposal.id,
    input: {
      expectedPublicationId: null,
      submittedRevisionId: templateHead,
      comment: "Approved.",
    },
    ifMatch: (await review.proposal({ actor: dave, proposalId: proposal.id }))
      .etag,
    idempotencyKey: randomUUID(),
    requestId: randomUUID(),
  });

  // Each new word sits only in a field the old index text left out: a slide's body and its
  // speaker notes, a flow's label, an image's caption.
  const story = await create(
    "Quarterly pitch",
    "story",
    [
      "---",
      "kind: customer-pitch",
      "template: corporate",
      'title: "Quarterly pitch"',
      'customer: "Acme"',
      "story:",
      "  routes:",
      "    - id: rt-main",
      "      title: Main",
      "      default: true",
      "      stops: [s-open, s-found]",
      "---",
      "",
      "--- {#s-open layout=cover}",
      "# Quarterly pitch",
      "",
      "--- {#s-found layout=title-content}",
      "# What we found",
      `The rollout reached ${REBUILT.slide} before the freeze.`,
      "",
      "::notes",
      `Mention ${REBUILT.notes} before the questions.`,
      "::",
      "",
    ].join("\n"),
  );
  const pipes = await create(
    "Pipes",
    "diagram",
    `diagram: "1"\ntitle: Pipes\nnodes:\n  - id: src\n  - id: dst\nflows:\n  - { from: src, to: dst, label: ${REBUILT.flow} }\n`,
  );
  const objectId = randomUUID(),
    objectKey = `image/${randomUUID()}`,
    bytes = randomBytes(64),
    hash = `sha256:${sha(bytes)}`;
  await db.query(
    "INSERT INTO asset_objects(id,object_key,content_hash,byte_length,content_type,status) VALUES($1,$2,$3,$4,'image/png','validated')",
    [objectId, objectKey, hash, bytes.length],
  );
  await db.query("INSERT INTO asset_bytes(object_key,bytes) VALUES($1,$2)", [
    objectKey,
    bytes,
  ]);
  const pier = (
    await content.createImage({
      actor: pat,
      folderId: desk.id,
      title: "Pier",
      descriptor: `asset: ${hash}\ntitle: Pier\nalt: A pier\ncaption: ${REBUILT.caption}\n`,
      assetId: objectId,
      requestId: randomUUID(),
    })
  ).value;
  const runbook = await create("Runbook", "doc", MARKDOWN);
  const ids = {
    story: story.id,
    diagram: pipes.id,
    image: pier.id,
    markdown: runbook.id,
  };
  const words = {
    story: [REBUILT.slide, REBUILT.notes],
    diagram: [REBUILT.flow],
    image: [REBUILT.caption],
    markdown: [],
  };
  /** `{ kind: [{ body, extracted }] }`: every index row of the four documents. */
  const indexRows = async () => {
    const found = {};
    for (const [kind, id] of Object.entries(ids))
      found[kind] = (
        await db.query(
          "SELECT body_text,extracted FROM document_search_text WHERE document_id=$1 ORDER BY source",
          [id],
        )
      ).rows.map((r) => ({ body: r.body_text, extracted: r.extracted }));
    return found;
  };

  // Each row as a server before DG-478 left it: extracted, without the new words.
  for (const [kind, id] of Object.entries(ids))
    for (const word of words[kind])
      await db.query(
        "UPDATE document_search_text SET body_text=replace(body_text,$2,''),extracted=true WHERE document_id=$1",
        [id, word],
      );
  await db.query(
    "UPDATE document_search_text SET extracted=true WHERE document_id=ANY($1::uuid[])",
    [Object.values(ids)],
  );
  const before = await indexRows();
  for (const [kind, rows] of Object.entries(before)) {
    assert.equal(rows.length, 1, `${kind}: one head row`);
    assert.equal(rows[0].extracted, true, `${kind}: extracted before 109`);
    for (const word of words[kind])
      assert.equal(rows[0].body.includes(word), false, `${kind}: old text`);
  }

  // Migration 109 alone, through the real runner (the prefix directory stops at 109, so a
  // later migration's own rebuild, such as 111's part index, does not count here): exactly
  // the story, diagram and image rows are marked for a rebuild; the Markdown row is left alone.
  const THROUGH_109 = MIGRATION_FILES.slice(0, position + 1);
  await writeFile(
    join(prefixDirectory, MIGRATION_FILES[position]),
    await readFile(new URL(MIGRATION_FILES[position], migrationsDirectory)),
  );
  assert.deepEqual(
    await migrateManaged({
      connectionString: url.href,
      ssl: false,
      directory: prefixDirectory,
    }),
    prefixMigration(THROUGH_109, BEFORE.length),
  );
  const migrated = await indexRows();
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(migrated).map(([kind, rows]) => [
        kind,
        rows.map((r) => r.extracted),
      ]),
    ),
    { story: [false], diagram: [false], image: [false], markdown: [true] },
  );

  // The startup step rewrites exactly those three rows with the new text.
  assert.deepEqual(await backfillSearchText(store), {
    backfilled: 0,
    repaired: 3,
    done: true,
  });
  const rebuilt = await indexRows();
  for (const [kind, rows] of Object.entries(rebuilt)) {
    assert.equal(rows[0].extracted, true, `${kind}: extracted again`);
    for (const word of words[kind])
      assert.ok(rows[0].body.includes(word), `${kind}: ${word} indexed`);
  }
  assert.deepEqual(rebuilt.markdown, before.markdown);
});

test("migration 044 fails whole and clearly where pg_trgm is not allowed", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_trgm_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  const db = new pg.Client({ connectionString: url.href });
  await db.connect();
  t.after(async () => {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  // As Azure's allow-list (azure.extensions without PG_TRGM): CREATE
  // EXTENSION is refused before it runs.
  await db.query(
    `CREATE FUNCTION deny_extension() RETURNS event_trigger LANGUAGE plpgsql AS $$
     BEGIN
       RAISE EXCEPTION 'extension "pg_trgm" is not allow-listed' USING ERRCODE = '0A000';
     END $$`,
  );
  await db.query(
    "CREATE EVENT TRIGGER deny_extension ON ddl_command_start WHEN TAG IN ('CREATE EXTENSION') EXECUTE FUNCTION deny_extension()",
  );
  await assert.rejects(
    migrateManaged({ connectionString: url.href, ssl: false }),
    (error) =>
      error.code === "migration-extension-unavailable" &&
      /pg_trgm cannot be created: extension "pg_trgm" is not allow-listed/.test(
        error.cause?.message,
      ) &&
      /azure\.extensions/.test(error.cause?.hint),
  );
  // Nothing of 044 stays: the schema is at 43.
  const state = await db.query(
    `SELECT (SELECT max(version) FROM schema_migrations) AS version,
            to_regclass('public.document_search_text') AS search_table,
            to_regclass('public.search_index_state') AS state_table,
            (SELECT count(*)::int FROM pg_namespace WHERE nspname='extensions') AS schemas,
            (SELECT count(*)::int FROM pg_extension WHERE extname='pg_trgm') AS extensions`,
  );
  assert.deepEqual(state.rows[0], {
    version: 43,
    search_table: null,
    state_table: null,
    schemas: 0,
    extensions: 0,
  });
  // Once allowed, the same migration applies (with every later one).
  await db.query("DROP EVENT TRIGGER deny_extension");
  assert.deepEqual(
    await migrateManaged({ connectionString: url.href, ssl: false }),
    migratedFrom(43),
  );
});
