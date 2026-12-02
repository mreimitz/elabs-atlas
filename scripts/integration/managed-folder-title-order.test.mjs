// DG-477 (owner decision 2026-11-30): a folder's documents list A to Z by
// title on every page, in the explorer, the tree, the reference picker and
// MCP. Before, the listing paged in id order and every client sorted only the
// page it had, so a folder of more than one page showed a random first page.
// Proven on PostgreSQL through the read services every caller shares: a
// folder of mixed-case, numbered and accented titles, created out of order,
// pages A to Z (natural numbers, case- and accent-blind, ties by id) with no
// duplicate and no gap, for drafts and the published library alike; a cursor
// position from the id order is refused as an invalid cursor.
//
// DG-519: migration 108 first indexed the whole title, which failed on a
// database holding a title longer than the btree row limit (an older title,
// written before the application capped titles). The last two tests migrate
// such a database, and one that ran the first 108, to this build's schema.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import { indexPublication } from "../../server/managed/search-text.mjs";
import { SUPERSEDED_CHECKSUMS, migrateManaged } from "../migrate-managed.mjs";
import { SUPPORTED_SCHEMA_VERSION } from "../../server/managed/schema-version.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

/** The stores open on each test database, closed before it is dropped. */
const openStores = new Map();

/**
 * A fresh empty database, dropped after the test (its stores closed first).
 * Returns its connection string.
 */
async function emptyDatabase(t) {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_order_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  openStores.set(url.href, []);
  t.after(async () => {
    for (const store of openStores.get(url.href)) await store.close();
    openStores.delete(url.href);
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });
  return url.href;
}

/** A store on the test database `url`, closed before the database drops. */
function storeOn(url) {
  const store = createPostgresStore({ connectionString: url, ssl: false });
  openStores.get(url).push(store);
  return store;
}

/** A fresh migrated database, dropped after the test. */
async function database(t) {
  const url = await emptyDatabase(t);
  await migrateManaged({ connectionString: url, ssl: false });
  return storeOn(url);
}

const migrations = fileURLToPath(
  new URL("../../server/managed/migrations/", import.meta.url),
);

/**
 * A migration folder holding this build's migrations 1 to `through`, and,
 * when `last` is given, that file as the next one (`as` its name): the
 * schema of an older database.
 */
async function olderMigrations(t, through, last) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-older-migrations-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const file of await readdir(migrations))
    if (
      /^\d{3}-[a-z0-9-]+\.sql$/.test(file) &&
      Number(file.slice(0, 3)) <= through
    )
      await copyFile(join(migrations, file), join(dir, file));
  if (last) await copyFile(fileURLToPath(last.from), join(dir, last.as));
  return dir;
}

/**
 * `prefix` and `length` random characters: lower-case Latin letters, or,
 * with `wide`, characters outside the Basic Multilingual Plane (four bytes
 * each in UTF-8, and random, so no compression shrinks an index row).
 */
const randomTitle = (prefix, length, { wide = false } = {}) =>
  prefix +
  Array.from({ length }, () =>
    wide
      ? String.fromCodePoint(0x20000 + randomInt(0, 0xa000))
      : String.fromCharCode(0x61 + randomInt(0, 26)),
  ).join("");

/** The definitions of migration 108's two title indexes. */
async function titleIndexes(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query(
      "SELECT c.relname AS name, pg_get_indexdef(c.oid) AS def FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('documents_folder_title_scan','documents_visibility_title_scan') ORDER BY 1",
    );
    return rows;
  } finally {
    await client.end();
  }
}

/** A signed-in employee with a stored session. */
async function employee(store, displayName, objectId = randomUUID()) {
  const now = Date.now();
  const subject = await store.transaction((tx) =>
    tx.subjects.upsert({ tenantId, objectId, displayName }),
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

/** Grants `owner` the folder-owner role on `folderId`, in `tx`. */
const ownerGrant = (tx, owner, folderId) =>
  tx.grants.add({
    folderId,
    tenantId,
    principalType: "user",
    objectId: owner.objectId,
    role: "folder-owner",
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
      await ownerGrant(tx, owner, f.id);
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

/**
 * Writes `title` on the document `id` directly, as Atlas wrote titles before
 * it capped them, with the audit entry every document change needs.
 */
async function retitle(tx, actor, id, title) {
  const { rows } = await tx.query(
    "UPDATE documents SET title=$2,version=version+1 WHERE id=$1 RETURNING version",
    [id, title],
  );
  await tx.audit.append({
    ...audit(actor),
    resourceId: id,
    resourceVersion: String(rows[0].version),
  });
}

/**
 * DG-519: an older database, created at schema `through` through the store
 * of that time, with titles written directly, as Atlas wrote them before it
 * capped them. The folder `team` holds `titles(20)`, two of them replaced by
 * the longest titles a reader can still be shown (the API's 512 characters,
 * at most 2048 bytes): 512 Latin characters, and 512 characters of four
 * bytes each. The folder `attic` holds two titles no index row can hold
 * whole (past 2704 bytes); it is never listed, since no reader can be shown
 * them. Returns the documents and the folder owner's object id.
 */
async function olderFolders(t, url, through) {
  await migrateManaged({
    connectionString: url,
    ssl: false,
    directory: await olderMigrations(t, through),
  });
  const older = storeOn(url);
  const objectId = randomUUID();
  const author = await older.transaction((tx) =>
    tx.subjects.upsert({ tenantId, objectId, displayName: "Owner" }),
  );
  const folders = await older.transaction(
    async (tx) => {
      const made = [];
      for (const name of ["Older team", "Older attic"])
        made.push(
          await tx.folders.create({
            audit: audit(author),
            name,
            ownerIds: [author.id],
            accessMode: "restricted",
          }),
        );
      return made;
    },
    { policyMutation: true },
  );
  const long = [
    randomTitle("Legacy ", 505),
    randomTitle("", 512, { wide: true }),
  ];
  const oversized = [
    randomTitle("Attic ", 1000, { wide: true }),
    randomTitle("attic ", 700, { wide: true }),
  ];
  for (const title of oversized)
    assert.ok(Buffer.byteLength(title) > 2704, "past the btree row limit");
  const made = await older.transaction(async (tx) => {
    const docs = [];
    for (const title of titles(20, "older"))
      docs.push(await createIn(tx, author, folders[0].id, title, "shared"));
    for (const [i, title] of long.entries()) {
      await retitle(tx, author, docs[i].id, title);
      docs[i] = { ...docs[i], title };
    }
    for (const title of oversized) {
      const doc = await createIn(tx, author, folders[1].id, "Attic", "shared");
      await retitle(tx, author, doc.id, title);
    }
    return docs;
  });
  return { made, team: folders[0], objectId, long, oversized };
}

/** Every page of the folder `team`'s shared drafts for `owner`, A to Z. */
async function assertFolderPages(store, owner, team, made) {
  const reads = createManagedReadServices({ store, tenantId });
  for (const limit of [1, 3, 50]) {
    const { items } = await allPages((position) =>
      reads.scan({
        actor: owner,
        collection: "documents",
        filters: { visibility: "shared", folderId: team.id },
        position,
        limit,
      }),
    );
    assertTitleOrder(
      items,
      made.map((d) => d.id),
      `folder, limit ${limit}`,
    );
    // Each title is listed whole, not cut to the key's 512 characters.
    assert.deepEqual(
      items.map((item) => item.title).sort(),
      made.map((d) => d.title).sort(),
    );
  }
}

/** Both title indexes key on the title's first 512 characters. */
async function assertBoundedIndexes(url) {
  const indexes = await titleIndexes(url);
  assert.deepEqual(
    indexes.map((i) => i.name),
    ["documents_folder_title_scan", "documents_visibility_title_scan"],
  );
  for (const { name, def } of indexes)
    assert.match(
      def,
      /, \(?lower\("?left"?\(title, 512\)\)\)? COLLATE (?:public\.)?atlas_title, id\) WHERE \(deleted_at IS NULL\)$/,
      name,
    );
}

/** The stored titles of documents in `url` longer than `bytes`. */
async function titlesPast(url, bytes) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query(
      "SELECT title FROM documents WHERE octet_length(title)>$1",
      [bytes],
    );
    return rows.map((r) => r.title).sort();
  } finally {
    await client.end();
  }
}

test("DG-519: a database with titles past the index row limit migrates, and a folder of long titles pages A to Z", async (t) => {
  const url = await emptyDatabase(t);
  const { made, team, objectId, oversized } = await olderFolders(t, url, 107);
  // Migration 108 as it first landed refused this database: "index row
  // size ... exceeds btree version 4 maximum 2704".
  await migrateManaged({ connectionString: url, ssl: false });
  await assertBoundedIndexes(url);
  assert.deepEqual(await titlesPast(url, 2704), [...oversized].sort());
  const store = storeOn(url);
  const owner = await employee(store, "Owner", objectId);
  await store.transaction((tx) => ownerGrant(tx, owner, team.id), {
    policyMutation: true,
  });
  // A page that ends on a 512-character title continues: its position is
  // the whole title, the order key's prefix, counted by code point.
  await assertFolderPages(store, owner, team, made);
});

test("DG-519: a database that ran migration 108 as it first landed migrates on without drift", async (t) => {
  const url = await emptyDatabase(t);
  // Schema 108 with the first text of migration 108 (whole-title indexes).
  await migrateManaged({
    connectionString: url,
    ssl: false,
    directory: await olderMigrations(t, 107, {
      from: new URL(
        "../fixtures/migrations/108-folder-title-order.first.sql",
        import.meta.url,
      ),
      as: "108-folder-title-order.sql",
    }),
  });
  const before = await titleIndexes(url);
  assert.equal(before.length, 2);
  for (const { def } of before) assert.doesNotMatch(def, /512/);
  const result = await migrateManaged({ connectionString: url, ssl: false });
  assert.equal(result.version, SUPPORTED_SCHEMA_VERSION);
  await assertBoundedIndexes(url);
  // The row of 108 keeps the checksum it recorded, and the run is repeatable.
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query(
      "SELECT checksum FROM schema_migrations WHERE version=108",
    );
    assert.deepEqual(rows, [
      { checksum: SUPERSEDED_CHECKSUMS[108].checksums[0] },
    ]);
  } finally {
    await client.end();
  }
  assert.deepEqual(
    await migrateManaged({ connectionString: url, ssl: false }),
    { version: SUPPORTED_SCHEMA_VERSION, applied: 0 },
  );
  // A title past the row limit can be stored again, and a folder of long
  // titles pages A to Z.
  const store = storeOn(url);
  const owner = await employee(store, "Owner");
  const team = await folder(store, owner, "Team");
  const attic = await folder(store, owner, "Attic");
  const oversized = randomTitle("Attic ", 1000, { wide: true });
  const made = await store.transaction(async (tx) => {
    const docs = [];
    for (const title of titles(8, "after"))
      docs.push(await createIn(tx, owner, team.id, title, "shared"));
    const title = randomTitle("Legacy ", 505);
    await retitle(tx, owner, docs[0].id, title);
    docs[0] = { ...docs[0], title };
    const doc = await createIn(tx, owner, attic.id, "Attic", "shared");
    await retitle(tx, owner, doc.id, oversized);
    return docs;
  });
  assert.deepEqual(await titlesPast(url, 2704), [oversized]);
  await assertFolderPages(store, owner, team, made);
});

/**
 * DG-523: every `title` string anywhere in `value` (a read's answer) is one
 * the API may carry: at most 512 characters and 2048 bytes.
 */
function assertBoundedTitles(value, label) {
  if (Array.isArray(value)) {
    for (const v of value) assertBoundedTitles(v, label);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, v] of Object.entries(value)) {
    if (key === "title" && typeof v === "string") {
      assert.ok([...v].length <= 512, `${label}: a title past 512 characters`);
      assert.ok(
        Buffer.byteLength(v) <= 2048,
        `${label}: a title past 2048 bytes`,
      );
    } else assertBoundedTitles(v, label);
  }
}

/** `shown` is `stored`, or the start of `stored`: no character invented. */
function assertTitleFrom(shown, stored, label) {
  const s = [...shown],
    whole = [...stored];
  if (s.length === whole.length) assert.equal(shown, stored, label);
  else
    assert.equal(
      s.slice(0, -1).join(""),
      whole.slice(0, s.length - 1).join(""),
      `${label}: not the start of the stored title`,
    );
}

test("DG-523: a folder holding a legacy title over 512 characters or 2048 bytes lists, opens and is found", async (t) => {
  const store = await database(t);
  const owner = await employee(store, "Owner");
  const team = await folder(store, owner, "Team");
  // Written directly, as Atlas wrote titles before it capped them: 707 Latin
  // characters, and 600 characters of four bytes each (2400 bytes).
  const stored = {
    latin: randomTitle("Legacy ", 700),
    wide: "Legacy " + randomTitle("", 600, { wide: true }),
  };
  const made = await store.transaction(async (tx) => {
    const docs = {};
    for (const title of ["Alpha", "Zulu"])
      docs[title] = await createIn(tx, owner, team.id, title, "shared");
    for (const [name, title] of Object.entries(stored)) {
      const doc = await createIn(tx, owner, team.id, name, "shared");
      await retitle(tx, owner, doc.id, title);
      docs[name] = { ...doc, title };
    }
    return docs;
  });
  const reads = createManagedReadServices({ store, tenantId });
  // The folder lists every document, A to Z, on pages of 1 and of 50.
  for (const limit of [1, 50]) {
    const { items } = await allPages((position) =>
      reads.scan({
        actor: owner,
        collection: "documents",
        filters: { visibility: "shared", folderId: team.id },
        position,
        limit,
      }),
    );
    assert.deepEqual(
      items.map((item) => item.id).sort(),
      Object.values(made)
        .map((d) => d.id)
        .sort(),
      `limit ${limit}`,
    );
    assertBoundedTitles(items, `folder, limit ${limit}`);
    for (const item of items)
      assertTitleFrom(
        item.title,
        Object.values(made).find((d) => d.id === item.id).title,
        `folder, limit ${limit}`,
      );
  }
  // Each legacy document opens.
  for (const name of Object.keys(stored)) {
    const doc = await reads.authoringDocument({
      actor: owner,
      documentId: made[name].id,
    });
    assertBoundedTitles(doc, `open ${name}`);
    assertTitleFrom(doc.title, stored[name], `open ${name}`);
  }
  // Search needs the content engine, which this suite does not build; it is
  // proven through the real server in managed-legacy-title.test.mjs.
});
