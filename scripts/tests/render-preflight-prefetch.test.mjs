// DG-625: a render read checks each revision it renders first
// (`revisions.preflightRenderRecord`: its source size, catalog entries and
// image links). The Design overview's one read renders every design of a
// section after one scan page, so a check that always queried cost one
// statement per design (PostgreSQL: 35 statements for 3 designs, 41 for 9).
// A scan page's prefetch now answers each revision's first check from the
// measures it already read, so the checks send no statement, however many
// designs there are; a check of a revision the page did not read, or with
// parts already known, still queries.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readModelRepositories } from "../../server/managed/repositories/read-models.mjs";

const tenantId = randomUUID(),
  ownerId = randomUUID(),
  folderId = randomUUID();

const textOf = (sql) => (typeof sql === "string" ? sql : sql.text);

/**
 * A read transaction over `count` documents, each with one head revision of
 * `sourceBytes` bytes, 2 catalog entries and 1 image link. Answers the scan
 * page's statements; `sent` records every statement.
 */
function scanTx(count) {
  const docs = Array.from({ length: count }, () => ({
      id: randomUUID(),
      rev: randomUUID(),
    })),
    sent = [];
  const tx = {
    policyEpoch: "1",
    canWrite: () => false,
    write() {
      throw Object.assign(new Error(), { code: "read-only-transaction" });
    },
    async query(statement, values = []) {
      const sql = textOf(statement);
      sent.push({ sql, values });
      if (sql.includes("pg_attribute")) return { rows: [{}] };
      // The candidate page.
      if (sql.includes("($1::uuid IS NULL OR id>$1)"))
        return { rows: docs.map((d) => ({ id: d.id })) };
      // The page's light rows.
      if (sql.startsWith("SELECT d.id,d.owner_id,d.folder_id"))
        return {
          rows: docs.map((d) => ({
            id: d.id,
            owner_id: ownerId,
            folder_id: folderId,
            kind: "theme",
            head_revision_id: d.rev,
            version: "1",
            deleted: false,
            bytes: "10",
            copied: false,
          })),
        };
      // The page's document rows.
      if (sql.includes("JOIN unnest($1::uuid[],$2::bigint[]) AS p(id,bytes)"))
        return {
          rows: docs.map((d) => ({
            id: d.id,
            owner_id: ownerId,
            folder_id: folderId,
            kind: "theme",
            head_revision_id: d.rev,
            version: "1",
            deleted_at: null,
            publication_id: null,
          })),
        };
      // Each revision's measures, child measures and content size.
      if (sql.includes("AS batch_document_metadata"))
        return {
          rows: docs.map((d) => ({
            batch_document: d.id,
            batch_revision: d.rev,
            batch_actor: ownerId,
            revision_nodes: "1",
            raw_bytes: "120",
            header_bytes: "0",
            override_bases: false,
            catalog_nodes: "2",
            dependency_edges: "0",
            source_edges: "0",
            asset_links: "1",
            asset_bytes: "0",
            catalog_bytes: "0",
            child_bytes: "0",
            batch_content: "10",
            batch_document_metadata: "0",
          })),
        };
      // A check the page did not answer: as PostgreSQL would answer it.
      if (sql.startsWith("SELECT octet_length(source_bytes)::bigint"))
        return {
          rows: [
            { source_bytes: "120", new_catalog_entries: "2", new_assets: "1" },
          ],
        };
      return { rows: [] };
    },
  };
  Object.assign(tx, readModelRepositories(tx));
  return { tx, docs, sent };
}

const shared = (tx) =>
  tx.readModels.withMetadataBudget({
    maxBytes: "1000000",
    repeatable: true,
    shared: true,
  });

/** A scan page of every document, then each head's first render check. */
async function pageThenChecks(count) {
  const { tx, docs, sent } = scanTx(count),
    reads = shared(tx);
  await reads.documents
    .listCandidates({
      tenantId,
      after: null,
      limit: count,
      prefetch: {
        budget: {
          nodes: "100000",
          edges: "100000",
          rawBytes: "10000000",
          catalogMetadataBytes: "10000000",
          metadataBytes: "10000000",
          assetBytes: "10000000",
        },
      },
    })
    // Only the prefetch is under test: the page's own validation after it
    // meets a fake without folders or people.
    .catch(() => null);
  const before = sent.length,
    answers = [];
  for (const d of docs)
    answers.push(
      await reads.revisions.preflightRenderRecord({
        tenantId,
        documentId: d.id,
        revisionId: d.rev,
        knownCatalogReferences: [],
        knownAssetIds: [],
        maxSourceBytes: 2000000,
        maxNewCatalogEntries: 1000,
        maxNewAssets: 500,
      }),
    );
  return { reads, docs, sent, checks: sent.slice(before), answers };
}

test("DG-625: a scan page answers each revision's first render check, with no statement per design", async () => {
  const three = await pageThenChecks(3),
    nine = await pageThenChecks(9);
  assert.ok(
    three.sent.some(({ sql }) => sql.includes("AS batch_document_metadata")),
    "the page measured its revisions",
  );
  assert.deepEqual(
    three.checks.map(({ sql }) => sql),
    [],
    "3 designs: the checks sent no statement",
  );
  assert.deepEqual(
    nine.checks.map(({ sql }) => sql),
    [],
    "9 designs: the checks sent no statement",
  );
  assert.equal(nine.sent.length, three.sent.length, "3 or 9 designs alike");
  // The answers are the one-by-one read's: the source size, the catalog
  // entries and the image links of each revision.
  for (const answer of nine.answers)
    assert.deepEqual(answer, {
      sourceBytes: "120",
      newCatalogEntries: "2",
      newAssets: "1",
    });
});

test("DG-625: a check with parts already known, or of a revision the page did not read, still queries", async () => {
  const { reads, docs, sent } = await pageThenChecks(2);
  const check = (input) =>
    reads.revisions.preflightRenderRecord({
      tenantId,
      knownCatalogReferences: [],
      knownAssetIds: [],
      maxSourceBytes: 2000000,
      maxNewCatalogEntries: 1000,
      maxNewAssets: 500,
      ...input,
    });
  const queried = () =>
    sent.filter(({ sql }) =>
      sql.startsWith("SELECT octet_length(source_bytes)::bigint"),
    );
  await check({
    documentId: docs[0].id,
    revisionId: docs[0].rev,
    knownCatalogReferences: ["catalog:part"],
  });
  assert.equal(queried().length, 1, "a known part asks PostgreSQL");
  assert.deepEqual(queried()[0].values, [
    docs[0].id,
    docs[0].rev,
    ["catalog:part"],
    [],
  ]);
  await check({ documentId: docs[1].id, revisionId: randomUUID() });
  assert.equal(queried().length, 2, "an unread revision asks PostgreSQL");
});

test("DG-625: a prefetched answer still refuses a revision past the render's limits", async () => {
  const { reads, docs } = await pageThenChecks(1);
  await assert.rejects(
    reads.revisions.preflightRenderRecord({
      tenantId,
      documentId: docs[0].id,
      revisionId: docs[0].rev,
      knownCatalogReferences: [],
      knownAssetIds: [],
      maxSourceBytes: 100,
      maxNewCatalogEntries: 1000,
      maxNewAssets: 500,
    }),
    { code: "read-budget-exceeded" },
  );
});

/**
 * The set prefetch (`prefetch: {budget, sets: true}`, with or without
 * `page`): one set statement answers each document's row and its head
 * revision's measures and child measures. `sent` records every statement.
 */
function setTx(count) {
  const docs = Array.from({ length: count }, () => ({
      id: randomUUID(),
      rev: randomUUID(),
    })),
    sent = [];
  const tx = {
    policyEpoch: "1",
    canWrite: () => false,
    write() {
      throw Object.assign(new Error(), { code: "read-only-transaction" });
    },
    async query(statement, values = []) {
      const sql = textOf(statement);
      sent.push({ sql, values });
      if (sql.includes("pg_attribute")) return { rows: [{}] };
      if (sql.includes("($1::uuid IS NULL OR id>$1)"))
        return { rows: docs.map((d) => ({ id: d.id })) };
      if (sql.startsWith("WITH RECURSIVE c(doc,rev)"))
        return {
          rows: docs.map((d) => ({
            batch_document: d.id,
            batch_revision: d.rev,
            batch_first: true,
            batch_bytes: "10",
            batch_found: true,
            id: d.id,
            folder_id: folderId,
            owner_id: ownerId,
            title: "Theme",
            kind: "theme",
            visibility: "tenant",
            head_revision_id: d.rev,
            publication_id: null,
            version: "1",
            deleted_at: null,
            created_at: null,
            creation_xid: "1",
            published_as: null,
            updated_at: null,
            deleted_with_folder_id: null,
            parent_document_id: null,
            source_document_id: null,
            source_publication_id: null,
            source_revision_id: null,
            batch_copied: false,
            batch_descriptors: [],
            batch_root_authors: [ownerId],
            batch_grants: [],
            batch_metadata: "0",
            batch_authority: [],
            batch_actor: ownerId,
            revision_nodes: "1",
            raw_bytes: "120",
            header_bytes: "0",
            override_bases: false,
            catalog_nodes: "2",
            dependency_edges: "0",
            source_edges: "0",
            asset_links: "1",
            asset_bytes: "0",
            catalog_bytes: "0",
            child_bytes: "0",
            batch_content: "10",
          })),
        };
      if (sql.startsWith("SELECT octet_length(source_bytes)::bigint"))
        return {
          rows: [
            { source_bytes: "120", new_catalog_entries: "2", new_assets: "1" },
          ],
        };
      return { rows: [] };
    },
  };
  Object.assign(tx, readModelRepositories(tx));
  return { tx, docs, sent };
}

/** A set-prefetched scan page of every document, then each head's check. */
async function setPageThenChecks(count, page) {
  const { tx, docs, sent } = setTx(count),
    reads = shared(tx);
  await reads.documents
    .listCandidates({
      tenantId,
      after: null,
      limit: count,
      prefetch: {
        budget: {
          nodes: "100000",
          edges: "100000",
          rawBytes: "10000000",
          catalogMetadataBytes: "10000000",
          metadataBytes: "10000000",
          assetBytes: "10000000",
        },
        sets: true,
        ...(page ? { page: true } : {}),
      },
    })
    // Only the prefetch is under test: the page's own validation after it
    // meets a fake without folders or people.
    .catch(() => null);
  const before = sent.length,
    answers = [];
  for (const d of docs)
    answers.push(
      await reads.revisions.preflightRenderRecord({
        tenantId,
        documentId: d.id,
        revisionId: d.rev,
        knownCatalogReferences: [],
        knownAssetIds: [],
        maxSourceBytes: 2000000,
        maxNewCatalogEntries: 1000,
        maxNewAssets: 500,
      }),
    );
  return { sent, checks: sent.slice(before), answers };
}

for (const page of [false, true])
  test(`DG-625: a set prefetch${page ? " of a scan page" : ""} answers each revision's first render check, with no statement per design`, async () => {
    const three = await setPageThenChecks(3, page),
      nine = await setPageThenChecks(9, page);
    assert.ok(
      three.sent.some(({ sql }) => sql.startsWith("WITH RECURSIVE c(doc,rev)")),
      "the page read its documents in the set statement",
    );
    assert.deepEqual(
      three.checks.map(({ sql }) => sql),
      [],
      "3 designs: the checks sent no statement",
    );
    assert.deepEqual(
      nine.checks.map(({ sql }) => sql),
      [],
      "9 designs: the checks sent no statement",
    );
    assert.equal(nine.sent.length, three.sent.length, "3 or 9 designs alike");
    for (const answer of nine.answers)
      assert.deepEqual(answer, {
        sourceBytes: "120",
        newCatalogEntries: "2",
        newAssets: "1",
      });
  });
