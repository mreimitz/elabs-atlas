// DG-477 (owner decision 2026-11-30): a folder's documents list A to Z by
// title on every page, in the explorer, the tree, the reference picker and
// MCP. Before, the listing paged in id order and every client sorted only the
// page it had, so a folder of more than one page showed a random first page.
// Proven on PostgreSQL through the read services every caller shares: a
// folder of mixed-case, numbered and accented titles, created out of order,
// pages A to Z (natural numbers, case- and accent-blind, ties by id) with no
// duplicate and no gap, for drafts and the published library alike; a cursor
// position from the id order is refused as an invalid cursor.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { indexPublication } from "../../server/managed/search-text.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

/** A fresh migrated database, dropped after the test. */
async function database(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_order_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  return store;
}

/** A signed-in employee with a stored session. */
async function employee(store, displayName) {
  const now = Date.now();
  const subject = await store.transaction((tx) =>
    tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
  );
  const session = await store.transaction((tx) =>
    tx.sessions.create({
      subjectId: subject.id,
      tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      csrfHash: "c".repeat(64),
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

const audit = (actor) => ({
  actorId: actor.id,
  action: "order.fixture",
  requestId: randomUUID(),
});

/** A restricted folder owned by `owner` alone. */
function folder(store, owner, name) {
  return store.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        audit: audit(owner),
        name,
        ownerIds: [owner.id],
        accessMode: "restricted",
      });
      await tx.grants.add({
        folderId: f.id,
        tenantId,
        principalType: "user",
        objectId: owner.objectId,
        role: "folder-owner",
      });
      return f;
    },
    { policyMutation: true },
  );
}

/** Creates a document titled `title` in `tx`, as `author`. */
function createIn(tx, author, folderId, title, visibility) {
  return tx.documents.create({
    folderId,
    ownerId: author.id,
    title,
    kind: "diagram",
    visibility,
    revision: {
      actorId: author.id,
      sourceBytes: Buffer.from("diagram: 1\nnodes: []\nedges: []\n"),
      valid: true,
      schemaVersion: "1",
      rendererVersion: "fixture",
    },
    audit: audit(author),
  });
}

/** Publishes `doc`'s head revision as its first publication, in `tx`. */
async function publishIn(tx, owner, doc) {
  const p = await tx.proposals.insert({
    tenantId,
    targetDocumentId: doc.id,
    submittedDocumentId: doc.id,
    submittedRevisionId: doc.headRevisionId,
    expectedPublicationId: null,
    authorId: owner.id,
    submittedTitle: doc.title,
    submittedKind: doc.kind,
    submissionSummary: "Fixture",
    audit: audit(owner),
  });
  await tx.query(
    "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
    [p.id, owner.id],
  );
  await tx.audit.append({
    ...audit(owner),
    resourceId: p.id,
    resourceVersion: "2",
  });
  const pub = await tx.publications.insert({
    tenantId,
    documentId: doc.id,
    number: 1,
    revisionDocumentId: doc.id,
    revisionId: doc.headRevisionId,
    proposalId: p.id,
    authorId: owner.id,
    approverId: owner.id,
    rendererVersion: "fixture",
    audit: audit(owner),
  });
  await tx.query(
    "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
    [doc.id, pub.id],
  );
  await indexPublication(tx, doc.id, pub.id);
  await tx.audit.append({
    ...audit(owner),
    resourceId: doc.id,
    resourceVersion: (await tx.documents.get(doc.id)).version,
  });
  return pub;
}

/**
 * The titles of one folder: numbered ones that sort wrongly as plain text
 * ("Doc 10" before "Doc 2"), the same word in several cases and with and
 * without accents, and plain words. `n` of them, in a fixed shuffled order.
 */
function titles(n, salt) {
  const words = [
    "alpha",
    "Alpha",
    "ALPHA",
    "Éclair",
    "eclair",
    "Zebra",
    "zebra",
    "beta",
    "Beta",
    "Ölmühle",
    "olive",
    "Mango",
    "mango",
    "kiwi",
    "Kiwi",
  ];
  const out = [];
  for (let i = 0; out.length < n; i++)
    out.push(
      i % 3 === 0
        ? `Doc ${i}`
        : i % 3 === 1
          ? `${words[i % words.length]} ${salt}`
          : `${words[(i * 7) % words.length]}`,
    );
  // A fixed shuffle (a linear congruential sequence), so the creation order
  // is neither the title order nor the order of the ids PostgreSQL assigns.
  let seed = 477;
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** What a reader of the folder sees as A to Z: the order the server keeps. */
const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

/** Every page of `list(position)`: the pages' items, in order, and the count. */
async function allPages(list) {
  const items = [];
  let position = null,
    pages = 0;
  for (; pages < 500;) {
    const page = await list(position);
    pages++;
    items.push(...page.items);
    assert.equal(page.exhausted, page.nextPosition === null);
    if (page.nextPosition === null) break;
    position = page.nextPosition;
  }
  return { items, pages };
}

/**
 * `items` are A to Z by title (ties by id), with no duplicate, and exactly
 * the `expected` ids.
 */
function assertTitleOrder(items, expected, label) {
  const ids = items.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, `${label}: a duplicate item`);
  assert.deepEqual(
    [...ids].sort(),
    [...expected].sort(),
    `${label}: a missing or extra item`,
  );
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1],
      b = items[i];
    const order = collator.compare(a.title, b.title);
    assert.ok(
      order < 0 || (order === 0 && a.id < b.id),
      `${label}: "${a.title}" (${a.id}) listed before "${b.title}" (${b.id}) at ${i}`,
    );
  }
}

test("a folder's documents page A to Z by title, with no duplicate and no gap", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner");
  const team = await folder(store, owner, "Team");
  const other = await folder(store, owner, "Other");
  const shared = titles(130, "shared"),
    drafts = titles(24, "draft");
  const made = { shared: [], private: [] };
  // Created out of title order, in small transactions, interleaved with
  // documents of another folder that must never appear.
  for (let at = 0; at < shared.length; at += 10)
    await store.transaction(async (tx) => {
      for (const title of shared.slice(at, at + 10))
        made.shared.push(await createIn(tx, owner, team.id, title, "shared"));
      await createIn(tx, owner, other.id, "Aardvark elsewhere", "shared");
    });
  await store.transaction(async (tx) => {
    for (const title of drafts)
      made.private.push(await createIn(tx, owner, team.id, title, "private"));
  });
  // The fixture really is out of order: creation order is not A to Z.
  assert.notDeepEqual(
    made.shared.map((d) => d.title),
    [...made.shared.map((d) => d.title)].sort(collator.compare),
  );
  const reads = createManagedReadServices({ store, tenantId });
  const listing = (filters, limit) => (position) =>
    reads.scan({
      actor: owner,
      collection: "documents",
      filters,
      position,
      limit,
    });
  // Page sizes that split runs of equal titles across pages, and the default.
  for (const limit of [1, 7, 50]) {
    const sharedPages = await allPages(
      listing({ visibility: "shared", folderId: team.id }, limit),
    );
    assertTitleOrder(
      sharedPages.items,
      made.shared.map((d) => d.id),
      `shared drafts, limit ${limit}`,
    );
    assert.ok(sharedPages.pages >= Math.ceil(130 / limit));
    const mine = await allPages(
      listing(
        { visibility: "private", authorId: owner.id, folderId: team.id },
        limit,
      ),
    );
    assertTitleOrder(
      mine.items,
      made.private.map((d) => d.id),
      `my drafts, limit ${limit}`,
    );
  }
  // The first page holds the folder's first titles A to Z, and numbered
  // titles come in natural order ("Doc 3" before "Doc 12").
  const first = await listing(
    { visibility: "shared", folderId: team.id },
    5,
  )(null);
  assert.deepEqual(
    first.items.map((item) => item.title),
    [...made.shared]
      .sort(
        (a, b) => collator.compare(a.title, b.title) || (a.id < b.id ? -1 : 1),
      )
      .slice(0, 5)
      .map((d) => d.title),
  );
  const numbered = (
    await allPages(listing({ visibility: "shared", folderId: team.id }, 50))
  ).items
    .map((item) => item.title)
    .filter((title) => /^Doc \d+$/.test(title))
    .map((title) => Number(title.slice(4)));
  assert.deepEqual(
    numbered,
    [...numbered].sort((a, b) => a - b),
  );
  assert.ok(numbered.includes(3) && numbered.includes(12));

  // A position of the former id order (a bare document id) is no title
  // position: the listing refuses it as an invalid cursor, which every
  // client answers by starting the listing again.
  for (const stale of [
    made.shared[0].id,
    { id: made.shared[0].id },
    { title: "alpha", id: "not-an-id" },
    { title: "alpha", id: made.shared[0].id, extra: 1 },
    { title: "a\u0000b", id: made.shared[0].id },
    { title: "x".repeat(513), id: made.shared[0].id },
  ])
    await assert.rejects(
      listing({ visibility: "shared", folderId: team.id }, 7)(stale),
      (e) => e.code === "invalid-cursor" && e.status === 400,
      JSON.stringify(stale).slice(0, 80),
    );
  // A listing without a folder keeps its id order and its id positions.
  const unscoped = await listing({ visibility: "shared" }, 7)(null);
  assert.equal(typeof unscoped.nextPosition, "string");
  await listing({ visibility: "shared" }, 7)(unscoped.nextPosition);
});

test("a folder's published library pages A to Z by its shown title", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner");
  const team = await folder(store, owner, "Library team");
  const other = await folder(store, owner, "Library other");
  const published = [],
    publications = new Map();
  const list = titles(60, "published");
  for (let at = 0; at < list.length; at += 10)
    await store.transaction(async (tx) => {
      for (const title of list.slice(at, at + 10)) {
        const d = await createIn(tx, owner, team.id, title, "shared");
        publications.set(d.id, (await publishIn(tx, owner, d)).id);
        published.push(d);
      }
      const elsewhere = await createIn(
        tx,
        owner,
        other.id,
        "Aardvark elsewhere",
        "shared",
      );
      await publishIn(tx, owner, elsewhere);
    });
  const reads = createManagedReadServices({ store, tenantId });
  for (const limit of [1, 9]) {
    const { items } = await allPages((position) =>
      reads.scan({
        actor: owner,
        collection: "library",
        filters: { folderId: team.id },
        position,
        limit,
      }),
    );
    // A library item's id is its document's; equal titles come in the
    // order of their publications' ids.
    assertTitleOrder(
      items.map((item) => ({ ...item, id: item.publicationId })),
      published.map((d) => publications.get(d.id)),
      `library, limit ${limit}`,
    );
    assert.deepEqual(
      items.map((item) => item.id).sort(),
      published.map((d) => d.id).sort(),
      `library, limit ${limit}: a missing or extra document`,
    );
  }
  await assert.rejects(
    reads.scan({
      actor: owner,
      collection: "library",
      filters: { folderId: team.id },
      position: randomUUID(),
      limit: 9,
    }),
    (e) => e.code === "invalid-cursor",
  );
});
