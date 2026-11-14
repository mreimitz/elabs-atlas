// DG-337: the project list and the project page read the documents they
// reference in sets (`documents.prefetchRecords` and one row statement)
// before deciding each one on its own; read models without the set read
// (`documents.prefetchRecords`) read one by one.
// The decisions themselves are proven on PostgreSQL
// (scripts/integration/managed-projects.test.mjs, the set-read comparison).
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  PAGE_TEXTS_SQL,
  createProjectServices,
  listReferences,
  projectReferences,
} from "../../server/managed/project-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const tenantId = randomUUID();
const id = () => randomUUID();
const ws = (x) => `ws/${x}`;
const BUDGET = {
  nodes: 10n,
  edges: 10n,
  rawBytes: 10n,
  catalogMetadataBytes: 10n,
  metadataBytes: 10n,
  assetBytes: 10n,
  folderMembers: 10,
};
const projectText = (releases) =>
  `kind: project\nname: P\nslug: p\ntype: software\n${releases ? `releases: ${ws(releases)}\n` : ""}`;

/**
 * A read transaction that records what the list and the page read; `texts`
 * answers the page's text statement.
 */
function fakeTx(rows, texts = []) {
  const tx = {
    policyEpoch: 1n,
    sent: [],
    prefetches: [],
    trees: [],
    tagReads: [],
    held: new Map(),
    heldReads: [],
    // Every metadata budget the services built (`withMetadataBudget`).
    budgets: [],
    async query(sql, params) {
      tx.sent.push({ sql, params });
      return { rows: sql.includes("AS head_bytes") ? texts : [] };
    },
    readModels: {
      withMetadataBudget: (options) => (
        tx.budgets.push(options),
        {
          folders: {
            async prefetchTree(v) {
              tx.trees.push({ options, ...v });
              return [];
            },
          },
          documents: {
            async prefetchRecords(v) {
              tx.prefetches.push({ options, ...v });
            },
            // The rows the prefetch holds (`held`), the rest unanswered.
            prefetchedRows(ids) {
              tx.heldReads.push({ options, ids });
              return {
                rows: new Map(
                  ids
                    .filter((i) => tx.held.has(i))
                    .map((i) => [i, tx.held.get(i)]),
                ),
                unanswered: ids.filter((i) => !tx.held.has(i)),
              };
            },
          },
        }
      ),
    },
    projects: {
      async candidates() {
        return rows;
      },
      async followersOf() {
        return new Map();
      },
    },
    tags: {
      async folderTags(folderIds) {
        tx.tagReads.push(folderIds);
        return Object.fromEntries(folderIds.map((f) => [f, []]));
      },
      async adoptionDone() {
        return true;
      },
    },
    comments: {
      async people() {
        return [];
      },
    },
  };
  return tx;
}

/**
 * `fakeTx` whose read models lack every set entry point (the folder tree,
 * the documents set read and its held rows), as the differential suite's
 * per-item store hands them out.
 */
function perItemTx(rows, texts = []) {
  const tx = fakeTx(rows, texts);
  tx.readModels = {
    withMetadataBudget: () => ({ folders: {}, documents: {} }),
  };
  return tx;
}

function services(tx) {
  const context = {
    settings: { tenantId },
    store: { read: (fn) => fn(tx) },
    async authenticate() {
      return { now: Date.now(), readBudget: { ...BUDGET } };
    },
    // Every folder is out of reach: each card stops at its folder decision.
    async load() {
      throw new StoreError("not-found");
    },
  };
  const noop = async () => {};
  return createProjectServices({
    context,
    content: {
      prepareProjectFile: noop,
      placeProjectFile: noop,
      save: noop,
      preparedCommands: { prepareSave: noop },
    },
    folders: { createProjectFolder: noop },
  });
}

const actor = { id: randomUUID() };

test("the page references are its image, about, releases, gallery, first 32 products and related, each once", () => {
  const [image, about, releases, g1, g2, r1] = Array.from({ length: 6 }, id);
  const products = Array.from({ length: 40 }, id);
  assert.deepEqual(
    projectReferences({
      image: ws(image),
      about: ws(about),
      releases: ws(releases),
      gallery: [ws(g1), ws(g2), ws(image), "not a reference"],
      products: products.map(ws),
      related: [ws(r1), ws(about)],
      links: [ws(id())],
    }),
    [image, about, releases, g1, g2, ...products.slice(0, 32), r1],
  );
  assert.deepEqual(projectReferences({}), []);
  assert.deepEqual(projectReferences(null), []);
});

test("a list batch references every project and the releases either of its texts names", () => {
  const [p1, p2, rA, rB] = [id(), id(), id(), id()];
  const parsed = [];
  const out = listReferences(
    [
      {
        documentId: p1,
        publicationText: projectText(rA),
        headText: projectText(rB),
      },
      { documentId: p2, publicationText: null, headText: projectText(rA) },
    ],
    (text) => {
      parsed.push(text);
      if (text.includes(rB)) return { releases: ws(rB) };
      return { releases: ws(rA) };
    },
  );
  assert.deepEqual(out.documentIds, [p1, p2, rA, rB]);
  assert.deepEqual(out.releases, [rA, rB]);
  assert.equal(parsed.length, 3, "a missing text is not parsed");
  // A text that does not parse adds nothing; its card fails on its own.
  assert.deepEqual(
    listReferences([{ documentId: p1, headText: "x" }], () => {
      throw new Error("bad");
    }),
    { documentIds: [p1], releases: [] },
  );
});

test("the list reads a batch's documents in one prefetch, the releases it does not hold in one statement, and no tags", async () => {
  const rows = Array.from({ length: 5 }, (_, i) => {
    const documentId = id(),
      release = i < 3 ? id() : null;
    return {
      documentId,
      folderId: id(),
      title: `P${i}`,
      visibility: "shared",
      authorId: actor.id,
      publicationId: id(),
      publicationText: projectText(release),
      headText: projectText(release),
      headRevisionId: id(),
      version: "1",
      area: "public",
      cursorAt: new Date(0).toISOString(),
      folderTags: [],
      tagsAdopted: true,
      release,
    };
  });
  const tx = fakeTx(rows);
  // The prefetch holds the first release's row.
  tx.held.set(rows[0].release, {
    id: rows[0].release,
    kind: "markdown",
    head_revision_id: id(),
    publication_id: null,
  });
  const listed = await services(tx).listProjects({ actor });
  // Every folder is out of reach: nothing is shown.
  assert.deepEqual(listed.items, []);
  const releases = rows.map((r) => r.release).filter(Boolean);
  assert.equal(tx.prefetches.length, 1, "one prefetch for the batch");
  assert.deepEqual(
    tx.trees,
    [
      {
        options: { maxBytes: "10", repeatable: true, shared: true },
        tenantId,
        maxFolders: 5000,
      },
    ],
    "the folder tree once per request",
  );
  const [p] = tx.prefetches;
  assert.equal(p.tenantId, tenantId);
  assert.deepEqual(p.ids, [...rows.map((r) => r.documentId), ...releases]);
  assert.deepEqual(
    Object.keys(p.budget).sort(),
    [
      "assetBytes",
      "catalogMetadataBytes",
      "edges",
      "metadataBytes",
      "nodes",
      "rawBytes",
    ],
    "exactly the six read counters",
  );
  assert.ok(Object.values(p.budget).every((v) => v === "10"));
  assert.deepEqual(p.options, {
    maxBytes: "10",
    repeatable: true,
    shared: true,
  });
  assert.deepEqual(
    tx.sent.map((s) => s.sql),
    [
      "SELECT id,kind,head_revision_id,publication_id FROM documents WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL",
    ],
    "the releases' rows the prefetch does not hold in one statement, no row read one by one",
  );
  assert.deepEqual(
    tx.heldReads,
    [
      {
        options: { maxBytes: "10", repeatable: true, shared: true },
        ids: releases,
      },
    ],
    "the releases are looked up in the prefetch first",
  );
  assert.deepEqual(tx.sent[0].params, [releases.slice(1)]);
  // The tags and the adoption state came with the candidates.
  assert.deepEqual(tx.tagReads, []);
});

// DG-337 (deliverable T review): a batch's set reads (the prefetch and the
// held rows) share one metadata budget; the folder tree has its own.
test("the list and the page build one metadata budget for a batch's set reads", async () => {
  const release = id();
  const rows = [
    {
      documentId: id(),
      folderId: id(),
      title: "P",
      visibility: "shared",
      authorId: actor.id,
      publicationId: null,
      publicationText: null,
      headText: projectText(release),
      headRevisionId: id(),
      version: "1",
      area: "public",
      cursorAt: new Date(0).toISOString(),
      folderTags: [],
      tagsAdopted: true,
    },
  ];
  const list = fakeTx(rows);
  await services(list).listProjects({ actor });
  assert.equal(list.prefetches.length, 1);
  assert.equal(list.heldReads.length, 1);
  assert.equal(
    list.budgets.length,
    2,
    "one for the folder tree, one for the batch",
  );
  const projectId = id(),
    about = id();
  const page = fakeTx(
    [],
    [
      {
        head_bytes: Buffer.from(`${projectText(null)}about: ${ws(about)}\n`),
        publication_bytes: null,
      },
    ],
  );
  await assert.rejects(
    services(page).getProject({ actor, documentId: projectId }),
    (e) => e.code === "not-found",
  );
  assert.equal(page.prefetches.length, 1);
  assert.equal(page.heldReads.length, 1);
  assert.equal(
    page.budgets.length,
    2,
    "one for the folder tree, one for the page's set reads",
  );
});

test("without the set read the list reads nothing in sets", async () => {
  const rows = [
    {
      documentId: id(),
      folderId: id(),
      title: "P",
      publicationId: null,
      publicationText: null,
      headText: projectText(id()),
      headRevisionId: id(),
      version: "1",
      area: "public",
      cursorAt: new Date(0).toISOString(),
    },
  ];
  const tx = perItemTx(rows);
  await services(tx).listProjects({ actor });
  assert.deepEqual(tx.prefetches, []);
  assert.deepEqual(tx.trees, []);
  assert.deepEqual(tx.sent, []);
  assert.deepEqual(tx.tagReads, []);
});

test("the page reads the project and every reference of both its texts in one prefetch before deciding", async () => {
  const projectId = id(),
    [about, oldAbout, picture, related] = Array.from({ length: 4 }, id);
  const head = `${projectText(null)}about: ${ws(about)}\nimage: ${ws(picture)}\ngallery:\n  - ${ws(picture)}\nrelated:\n  - ${ws(related)}\n`,
    published = `${projectText(null)}about: ${ws(oldAbout)}\n`;
  const tx = fakeTx(
    [],
    [
      {
        head_bytes: Buffer.from(head),
        publication_bytes: Buffer.from(published),
      },
    ],
  );
  // The fake refuses every load: the page is not found, after its set reads.
  await assert.rejects(
    services(tx).getProject({ actor, documentId: projectId }),
    (e) => e.code === "not-found",
  );
  assert.equal(tx.trees.length, 1, "the folder tree once");
  assert.equal(tx.prefetches.length, 1, "one prefetch for the page");
  assert.deepEqual(tx.prefetches[0].ids, [
    projectId,
    picture,
    about,
    related,
    oldAbout,
  ]);
  assert.equal(tx.sent.length, 2);
  assert.equal(tx.sent[0].sql, PAGE_TEXTS_SQL);
  assert.deepEqual(tx.sent[0].params, [projectId, "10"]);
  assert.match(tx.sent[1].sql, /WHERE id=ANY\(\$1::uuid\[\]\)/);
  assert.deepEqual(tx.sent[1].params, [[picture, about, related, oldAbout]]);
  // Without the set read, the page reads nothing before its decisions (not
  // even its texts).
  const oneByOne = perItemTx(
    [],
    [
      {
        head_bytes: Buffer.from(head),
        publication_bytes: Buffer.from(published),
      },
    ],
  );
  await assert.rejects(
    services(oneByOne).getProject({ actor, documentId: projectId }),
    (e) => e.code === "not-found",
  );
  assert.deepEqual(
    [oneByOne.prefetches, oneByOne.trees, oneByOne.sent],
    [[], [], []],
  );
});

// DG-338 (chips): the product page decides each sub-product's folder; with the
// tenant's folder tree read once before its first decision, those folders
// answer from it, so a page listing more sub-products sends no more statements
// (the count itself: scripts/integration/managed-statement-budget.test.mjs).
test("the product page reads the folder tree once before its decision", async () => {
  const productId = id();
  const tx = fakeTx([]);
  // The fake refuses every load: the product is not found, after the tree.
  await assert.rejects(
    services(tx).getProduct({ actor, documentId: productId }),
    (e) => e.code === "not-found",
  );
  assert.equal(tx.trees.length, 1, "the folder tree once");
  assert.equal(tx.trees[0].tenantId, tenantId);
  assert.deepEqual(tx.prefetches, [], "nothing else before the decision");
  assert.deepEqual(tx.sent, []);
  // Without the tree read, nothing is read in sets.
  const oneByOne = perItemTx([]);
  await assert.rejects(
    services(oneByOne).getProduct({ actor, documentId: productId }),
    (e) => e.code === "not-found",
  );
  assert.deepEqual(
    [oneByOne.prefetches, oneByOne.trees, oneByOne.sent],
    [[], [], []],
  );
});

test("before its decision the page loads both texts only when together they fit one raw-bytes budget", () => {
  // Never one text per budget (two budgets in all): the sum is bounded and
  // gates both columns. The bound itself runs on PostgreSQL in
  // managed-projects ("DG-337: the project list and every project page").
  const sql = PAGE_TEXTS_SQL.replaceAll(" ", "");
  assert.ok(
    sql.includes(
      "COALESCE(octet_length(h.source_bytes),0)::bigint+COALESCE(octet_length(r.source_bytes),0)::bigint<=$2::bigintASfits",
    ),
    "the sum of both texts is bounded by $2",
  );
  assert.ok(sql.includes("CASEWHENz.fitsTHENh.source_bytesENDAShead_bytes"));
  assert.ok(
    sql.includes("CASEWHENz.fitsTHENr.source_bytesENDASpublication_bytes"),
  );
  assert.equal(
    (sql.match(/source_bytes(?!\))/g) ?? []).length,
    2,
    "no text column outside the bound",
  );
});

test("a budget refusal of a later batch's set reads ends the list page with what it has", async () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({
    documentId: id(),
    folderId: id(),
    title: `P${i}`,
    publicationId: null,
    publicationText: null,
    headText: projectText(null),
    headRevisionId: id(),
    version: "1",
    area: "public",
    cursorAt: new Date(0).toISOString(),
  }));
  const refusing = (from) => {
    const tx = fakeTx(rows);
    const prefetch = tx.readModels.withMetadataBudget;
    tx.readModels.withMetadataBudget = (options) => {
      const reads = prefetch(options);
      return {
        ...reads,
        documents: {
          async prefetchRecords(v) {
            await reads.documents.prefetchRecords(v);
            if (tx.prefetches.length >= from)
              throw new StoreError("read-budget-exceeded");
          },
        },
      };
    };
    return tx;
  };
  // The second batch's set read is refused after 100 candidates.
  const tx = refusing(2);
  const listed = await services(tx).listProjects({ actor });
  assert.equal(tx.prefetches.length, 2);
  assert.deepEqual(listed.items, []);
  assert.equal(listed.exhausted, false);
  assert.notEqual(listed.nextPosition, null);
  // The first batch's is refused with nothing examined: the page fails.
  await assert.rejects(
    services(refusing(1)).listProjects({ actor }),
    (e) => e.code === "capacity-exceeded",
  );
});
