/**
 * DG-216 on PostgreSQL: workspace search also finds comment threads, each
 * decided by the comment policy exactly as opening it. A comment "prod
 * endpoint" is found by "endpoint" for a person who can read the document
 * and never for one who cannot; a draft thread never reaches a reader of the
 * publication; a deleted entry is never found; words match inside words,
 * ignoring case, every word must match, and LIKE wildcards are literal;
 * later pages carry no comments. Also shows the comment query can use
 * migration 046's trigram index, and times search with and without
 * comment hits (within 10%, DG-216's acceptance criterion).
 *
 * DG-486: comments are found by the ranked search's words, matching rule and
 * stage ladder (RS-38 contract 2): a word form, an accent-free word, a
 * spelling corrected through a word a document holds (only when the caller
 * can read a thread it finds), most of three or more words (`any`, with the
 * words missing); each hit names its part, link, marked snippet, last write
 * and stage, on the ranked search too; the queries use migration 129's
 * indexes.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { loadavg, tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../server/managed/catalog-compatibility.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { createCommentServices } from "../../server/managed/comment-services.mjs";
import { createManagedReadServices } from "../../server/managed/read-services.mjs";
import {
  createCommentSearch,
  commentFoldSql,
  commentVectorSql,
  COMMENT_SEARCH_LIMITS,
  useCommentSearchLogger,
} from "../../server/managed/comment-search.mjs";
import { validateManagedModel } from "../../server/managed/projections.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { buildManagedEngine } from "../build-managed-engine.mjs";
import { FRESH_MIGRATION } from "./migration-expectations.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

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
const diagram = (nodes) =>
  `diagram: "1"\ntitle: Shop\nkind: architecture\nnodes:\n${nodes
    .map((id) => `  - id: ${id}\n`)
    .join("")}flows:\n  - ${nodes[0]} -> ${nodes.at(-1)}\n`;

test("comment search on PostgreSQL finds only threads the caller may read", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_comment_search_${randomUUID().replaceAll("-", "")}`;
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
  const engineDir = await mkdtemp(join(tmpdir(), "atlas-comment-search-"));
  t.after(async () => {
    await db.end();
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    await rm(engineDir, { recursive: true, force: true });
  });
  await buildManagedEngine({ outDir: engineDir });
  const engine = await import(
    pathToFileURL(join(engineDir, "content-engine.mjs")).href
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
      expiresAt: now + 600000,
      writableUntil: now + 600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
  }
  // Pat and Dave own Desk, Eve reads it, Out has no access; only Pat owns
  // Vault.
  const pat = await employee("Pat"),
    dave = await employee("Dave"),
    eve = await employee("Eve"),
    out = await employee("Out");
  const settings = { store, tenantId, clock: Date.now };
  const compatibility = {
    contentCompatibility: createContentCompatibility({
      loadEngine: () => engine,
    }),
    catalogCompatibility: createCatalogCompatibility({
      loadEngine: () => engine,
    }),
  };
  const content = createContentServices({ ...settings, ...compatibility });
  const review = createReviewServices({ ...settings, ...compatibility });
  const comments = createCommentServices({ ...settings, ...compatibility });
  // The comment side may take its time here: these checks are about what it
  // finds, not how fast (a slow one is checked below, the timing at the end).
  const reads = createManagedReadServices({
    ...settings,
    loadEngine: () => engine,
    commentSearchLimits: { graceMs: 10_000 },
  });
  const without = createManagedReadServices({
    ...settings,
    loadEngine: () => engine,
    searchComments: false,
  });

  async function folder(folderName, ownerIds, grants) {
    return store.transaction(
      async (tx) => {
        const f = await tx.folders.create({
          name: folderName,
          ownerIds,
          accessMode: "restricted",
          audit: { actorId: pat.id, action: "fixture", requestId: "r" },
        });
        for (const [actor, role] of grants)
          await tx.grants.add({
            folderId: f.id,
            tenantId,
            principalType: "user",
            objectId: actor.objectId,
            role,
          });
        return f;
      },
      { policyMutation: true },
    );
  }
  const desk = await folder(
    "Desk",
    [pat.id, dave.id],
    [
      [pat, "folder-owner"],
      [dave, "folder-owner"],
      [eve, "reader"],
    ],
  );
  const vault = await folder("Vault", [pat.id], [[pat, "folder-owner"]]);
  const row = async (id) =>
    (
      await db.query(
        "SELECT head_revision_id,publication_id,version FROM documents WHERE id=$1",
        [id],
      )
    ).rows[0];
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
  }
  const create = async (folderId, title) =>
    (
      await content.create({
        actor: pat,
        input: {
          folderId,
          title,
          kind: "diagram",
          yaml: diagram(["a", "b"]),
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: randomUUID(),
      })
    ).value;
  const shop = await create(desk.id, "Shop");
  await publish(shop.id);
  const vaultDoc = await create(vault.id, "Vault plan");
  const thread = async (actor, documentId, body, elementId = "a") =>
    (
      await comments.createThread({
        actor,
        documentId,
        requestId: randomUUID(),
        anchor: { kind: "element", elementId },
        body,
      })
    ).thread;

  // Eve (a reader) comments on the publication; Pat comments on the draft
  // and on the Vault document.
  const prod = await thread(eve, shop.id, "The prod endpoint is slow.");
  const draft = await thread(pat, shop.id, "Draft ENDPOINT, not shared.", "b");
  const hidden = await thread(pat, vaultDoc.id, "Vault endpoint keys.");
  const wild = await thread(pat, shop.id, "100% done_x");
  assert.equal(prod.publicationId !== null, true);
  assert.equal(draft.publicationId, null);

  /** The first page's comment hits, schema-checked, as thread ids. */
  async function hits(actor, query, services = reads) {
    const page = await services.search({
      actor,
      query,
      position: null,
      limit: 50,
    });
    for (const hit of page.comments ?? [])
      validateManagedModel("CommentSearchHit", hit);
    return page.comments;
  }
  const ids = async (actor, query) =>
    (await hits(actor, query)).map((h) => h.threadId).sort();
  const sorted = (...list) => list.map((x) => x.id).sort();

  // Found by a word inside the text, ignoring case, by whoever may read it.
  assert.deepEqual(await ids(eve, "endpoint"), [prod.id], "reader: v1 only");
  assert.deepEqual(
    await ids(pat, "endpoint"),
    sorted(prod, draft, hidden),
    "owner: draft and Vault too",
  );
  assert.deepEqual(await ids(dave, "endpoint"), sorted(prod, draft));
  assert.deepEqual(await ids(out, "endpoint"), [], "no access, nothing");
  assert.deepEqual(await ids(eve, "NDPOI"), [prod.id], "inside a word");
  // Every word must match.
  assert.deepEqual(await ids(pat, "prod slow"), [prod.id]);
  assert.deepEqual(await ids(pat, "prod shared"), []);
  // LIKE wildcards are literal.
  assert.deepEqual(await ids(pat, "%"), [wild.id]);
  assert.deepEqual(await ids(pat, "e_x"), [wild.id]);
  assert.deepEqual(await ids(pat, "o_e"), []);

  // DG-486: contract 2's words and ladder. A word form ("study" finds
  // "studies") and an accent-free word, each at stage all.
  const studies = await thread(pat, shop.id, "Two studies of the Café résumé.");
  assert.deepEqual(await ids(pat, "study"), [studies.id]);
  assert.deepEqual(await ids(pat, "cafe RESUME"), [studies.id]);
  assert.deepEqual(await ids(pat, "CAFÉ"), [studies.id]);
  // A spelling corrected through a word a document holds (the lexicon), only
  // for a caller who can read a thread the corrected words find: Eve reads
  // the publication, not this draft thread, so hers falls through to none.
  const rollout = await create(desk.id, "Kubernetes rollout");
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM search_lexicon WHERE word='kubernetes'",
      )
    ).rows[0].n,
    1,
    "the document's word is in the lexicon",
  );
  const kube = await thread(pat, rollout.id, "Kubernetes upgrade blocked.");
  // A typo whose English word form differs ("kubernets" shares the form of
  // "kubernetes", so stage all already finds it).
  const [typo] = await hits(pat, "kubrnetes");
  assert.equal(typo.threadId, kube.id);
  assert.equal(typo.stage, "corrected");
  assert.equal(typo.corrected, "kubernetes");
  assert.deepEqual(await hits(eve, "kubrnetes"), []);
  // Three words, none holding them all: most of them (stage any), with the
  // word the entry lacks.
  const most = await hits(eve, "prod endpoint latency");
  assert.deepEqual(
    most.map((h) => [h.threadId, h.stage, h.missing]),
    [[prod.id, "any", ["latency"]]],
  );
  assert.deepEqual(await hits(out, "prod endpoint latency"), []);

  // What a DG-486 hit adds: the part, the link, the marked words, the last
  // write, the stage and the folder (Eve reads Desk, as a document hit
  // shows it).
  const [marked] = await hits(eve, "endpoint");
  assert.equal(marked.folderId, desk.id);
  assert.deepEqual(marked.part, { type: "element", id: "a", label: null });
  assert.equal(marked.link, `#m/doc/${shop.id}&comment=${prod.id}`);
  assert.deepEqual(marked.snippetRanges, [{ start: 9, end: 17 }]);
  assert.equal(
    marked.snippet.slice(9, 17),
    "endpoint",
    "the range marks the word",
  );
  assert.equal(marked.updatedAt, marked.createdAt);
  assert.equal(marked.stage, "all");
  // The ranked search finds the same threads, by the same policy, with its
  // own options: a prefix while typing, mode any, literal. This database's
  // part index is not built, so the documents answer on the old path
  // (`indexed: false`); the comment threads keep the ladder options there
  // too (the literal case below failed before the options reached it).
  assert.equal(
    (
      await reads.search({
        actor: pat,
        query: "endpoint",
        ranked: true,
        position: null,
        limit: 50,
      })
    ).indexed,
    false,
  );
  const ranked = async (actor, query, extra = {}) => {
    const page = await reads.search({
      actor,
      query,
      ranked: true,
      ...extra,
      position: null,
      limit: 50,
    });
    for (const hit of page.comments ?? [])
      validateManagedModel("CommentSearchHit", hit);
    return (page.comments ?? []).map((h) => h.threadId).sort();
  };
  assert.deepEqual(await ranked(eve, "endpoint"), [prod.id]);
  assert.deepEqual(await ranked(pat, "endpoint"), sorted(prod, draft, hidden));
  assert.deepEqual(await ranked(out, "endpoint"), []);
  assert.deepEqual(await ranked(eve, "endp", { typing: true }), [prod.id]);
  assert.deepEqual(await ranked(eve, "endp"), [prod.id], "infix");
  assert.deepEqual(await ranked(pat, "kubrnetes", { literal: true }), []);
  assert.deepEqual(
    await ranked(eve, "slow latency missing", { mode: "any" }),
    [],
    "one of three words is not most",
  );
  assert.deepEqual(await ranked(eve, "prod slow latency", { mode: "any" }), [
    prod.id,
  ]);
  // No comments with withoutComments (find's default).
  assert.equal(
    (
      await reads.search({
        actor: pat,
        query: "endpoint",
        ranked: true,
        withoutComments: true,
        position: null,
        limit: 50,
      })
    ).comments,
    undefined,
  );

  // DG-284 (Q7): a title-only search carries no comment hits and matches
  // titles only; any other titleOnly value is refused.
  const titleOnly = (query, flag = true) =>
    reads.search({
      actor: pat,
      query,
      titleOnly: flag,
      position: null,
      limit: 50,
    });
  const endpointTitles = await titleOnly("endpoint");
  assert.equal(endpointTitles.comments, undefined, "no comments");
  assert.deepEqual(endpointTitles.items, [], "no title holds endpoint");
  assert.ok(
    (await titleOnly("shop")).items.some((hit) => hit.id === shop.id),
    "Shop by its title",
  );
  for (const flag of [false, "true", 1])
    await assert.rejects(titleOnly("shop", flag), { code: "invalid-input" });

  // What a hit says: the reader sees the publication's title.
  const [eveHit] = await hits(eve, "endpoint");
  assert.equal(eveHit.documentId, shop.id);
  assert.equal(eveHit.documentTitle, "Shop");
  assert.equal(eveHit.documentKind, "diagram");
  assert.equal(eveHit.author.displayName, "Eve");
  assert.equal(eveHit.status, "open");
  assert.equal(eveHit.snippet, "The prod endpoint is slow.");

  // A reply is found by its own text, one hit per thread.
  const reply = await comments.reply({
    actor: eve,
    threadId: prod.id,
    requestId: randomUUID(),
    body: "Still slow, endpoint times out.",
  });
  const replies = await hits(eve, "endpoint");
  assert.equal(replies.length, 1, "one hit per thread");
  assert.equal(replies[0].entryId, reply.id, "newest entry");
  // A deleted entry is never found, by anyone.
  const gone = await comments.reply({
    actor: eve,
    threadId: prod.id,
    requestId: randomUUID(),
    body: "Remove this zebra note.",
  });
  assert.deepEqual(await ids(pat, "zebra"), [prod.id]);
  await comments.deleteEntry({
    actor: eve,
    entryId: gone.id,
    requestId: randomUUID(),
  });
  assert.deepEqual(await ids(pat, "zebra"), []);
  assert.deepEqual(await ids(eve, "zebra"), []);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int AS n FROM comment_entries WHERE deleted_at IS NOT NULL",
      )
    ).rows[0].n,
    1,
  );

  // Losing access hides the thread: Eve's grant is removed.
  await db.query(
    "DELETE FROM folder_grants WHERE folder_id=$1 AND object_id=$2",
    [desk.id, eve.objectId],
  );
  assert.deepEqual(await ids(eve, "endpoint"), [], "revoked reader");

  // A later page carries no comments.
  const later = await reads.search({
    actor: pat,
    query: "endpoint",
    position: randomUUID(),
    limit: 50,
  });
  assert.equal(later.comments, undefined);
  // Without the switch, no comments either (the timing baseline).
  assert.equal(await hits(pat, "endpoint", without), undefined);

  // The comment search runs on its own read connection, in parallel with the
  // documents (owner decision 2026-10-26). One that fails or is slow never
  // fails or holds up the document results: the page carries no comment
  // hits, a line is logged, and its connection is released either way.
  const degraded = [];
  useCommentSearchLogger((entry) => degraded.push(entry));
  t.after(() =>
    useCommentSearchLogger((entry) => console.log(JSON.stringify(entry))),
  );
  /** Store connections of this database still inside a transaction. */
  const busy = async () =>
    (
      await db.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname=$1 AND application_name='atlas-managed'
            AND state <> 'idle'`,
        [name],
      )
    ).rows[0].n;
  const withService = (commentSearchService) =>
    createManagedReadServices({
      ...settings,
      loadEngine: () => engine,
      commentSearchService,
    });
  const documentIds = async (services) => {
    const page = await services.search({
      actor: pat,
      query: "shop",
      position: null,
      limit: 50,
    });
    return { ids: page.items.map((i) => i.id), comments: page.comments };
  };
  const expected = (await documentIds(without)).ids;
  assert.deepEqual(expected, [shop.id], "the document side finds Shop");
  const failing = withService({
    limits: COMMENT_SEARCH_LIMITS,
    async search(tx) {
      await tx.query("SELECT 1");
      throw Object.assign(new Error("comment side down"), { code: "boom" });
    },
  });
  assert.deepEqual(await documentIds(failing), {
    ids: expected,
    comments: [],
  });
  assert.deepEqual(
    degraded.map(({ event, reason, code }) => ({ event, reason, code })),
    // The store reports an unknown failure as unavailable.
    [
      {
        event: "comment-search-degraded",
        reason: "failed",
        code: "store-unavailable",
      },
    ],
  );
  assert.equal(
    await busy(),
    0,
    "a failed comment search releases its connection",
  );
  // A slow one: the page does not wait for it, and its statement bound ends
  // it (and frees its connection) soon after.
  degraded.length = 0;
  const slow = withService({
    limits: { ...COMMENT_SEARCH_LIMITS, statementMs: 1500 },
    async search(tx) {
      await tx.query("SELECT pg_sleep(30)");
      return { items: [], truncated: false };
    },
  });
  const begin = performance.now();
  assert.deepEqual(await documentIds(slow), { ids: expected, comments: [] });
  const waited = performance.now() - begin;
  assert.ok(waited < 1000, `documents waited ${waited.toFixed(0)} ms`);
  assert.deepEqual(
    degraded.map(({ reason, settled }) => ({ reason, settled })),
    [{ reason: "late", settled: false }],
  );
  assert.equal(await busy(), 1, "the slow comment search is still running");
  const deadline = Date.now() + 5000;
  while ((await busy()) > 0 && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await busy(), 0, "the statement bound released its connection");

  // The comment query can use migration 046's trigram index.
  await db.query("BEGIN");
  await db.query("SET LOCAL enable_seqscan = off");
  const plan = (
    await db.query(
      "EXPLAIN SELECT id FROM comment_entries e WHERE e.deleted_at IS NULL AND lower(e.body) LIKE '%endpoint%'",
    )
  ).rows
    .map((r) => r["QUERY PLAN"])
    .join("\n");
  await db.query("ROLLBACK");
  t.diagnostic(`EXPLAIN comment search:\n${plan}`);
  assert.match(plan, /comment_entries_body_trgm/);
  // DG-486: the stages use migration 129's indexes: the words (all,
  // corrected, any) and the folded text's trigrams (infix).
  const explain = async (where) => {
    await db.query("BEGIN");
    await db.query("SET LOCAL enable_seqscan = off");
    const rows = (
      await db.query(
        `EXPLAIN SELECT id FROM comment_entries e WHERE e.deleted_at IS NULL AND ${where}`,
      )
    ).rows;
    await db.query("ROLLBACK");
    return rows.map((r) => r["QUERY PLAN"]).join("\n");
  };
  const words = await explain(
    `${commentVectorSql("e.body")} @@ to_tsquery('simple', 'endpoint')`,
  );
  t.diagnostic(`EXPLAIN comment words:\n${words}`);
  assert.match(words, /comment_entries_body_tsv/);
  const inside = await explain(`${commentFoldSql("e.body")} LIKE '%ndpoi%'`);
  t.diagnostic(`EXPLAIN comment infix:\n${inside}`);
  assert.match(inside, /comment_entries_fold_trgm/);

  // Timing: search with and without comment hits, on a document set with
  // 300 more comments (half matching). Alternating rounds, medians.
  for (let i = 0; i < 300; i += 1)
    await thread(
      pat,
      shop.id,
      i % 2 ? `Shop note ${i} about the endpoint` : `Unrelated remark ${i}`,
      i % 2 ? "a" : "b",
    );
  for (let i = 0; i < 6; i += 1) await create(desk.id, `Shop ${i}`);
  // `with` waits for every comment hit; `shipped` keeps the default wait
  // (COMMENT_SEARCH_LIMITS.graceMs) and counts the pages it degraded; `alone`
  // is the comment side by itself on its own read.
  const shipped = createManagedReadServices({
    ...settings,
    loadEngine: () => engine,
  });
  const alone = createCommentSearch({ ...settings, loadEngine: () => engine });
  const samples = { with: [], without: [], shipped: [], alone: [] };
  let dropped = 0;
  const timed = async (mode, services) => {
    const begin = performance.now();
    if (mode === "alone") {
      await store.read((tx) => alone.search(tx, pat, "shop"));
      samples.alone.push(performance.now() - begin);
      return;
    }
    const page = await services.search({
      actor: pat,
      query: "shop",
      position: null,
      limit: 50,
    });
    samples[mode]?.push(performance.now() - begin);
    // Timed with the comment hits actually delivered, never dropped.
    if (mode === "with") assert.equal(page.comments.length, 20);
    if (mode === "shipped" && page.comments.length !== 20) dropped += 1;
  };
  degraded.length = 0;
  for (let i = 0; i < 5; i += 1) {
    await timed("warm", reads);
    await timed("warm", without);
  }
  const load = loadavg()[0];
  for (let round = 0; round < 20; round += 1) {
    await timed("without", without);
    await timed("with", reads);
    await timed("shipped", shipped);
    await timed("alone");
  }
  const ordered = (list) => list.toSorted((a, b) => a - b);
  const median = (list) => ordered(list)[list.length >> 1];
  const p95 = (list) => ordered(list)[Math.ceil(list.length * 0.95) - 1];
  const ms = (value) => `${value.toFixed(1)} ms`;
  const versus = (mode) =>
    `${ms(median(samples[mode]))} (${((median(samples[mode]) / median(samples.without) - 1) * 100).toFixed(1)}%), p95 ${ms(p95(samples[mode]))}`;
  t.diagnostic(
    `search "shop", 20 rounds, load ${load.toFixed(1)}: without comments ${ms(median(samples.without))}, p95 ${ms(p95(samples.without))}; waiting for all ${versus("with")}; default ${COMMENT_SEARCH_LIMITS.graceMs} ms wait ${versus("shipped")}, ${dropped} of 20 pages without comment hits; comment side alone ${ms(median(samples.alone))}, p95 ${ms(p95(samples.alone))}`,
  );
});
