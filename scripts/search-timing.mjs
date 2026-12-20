/**
 * DG-480: times the ranked search (server/managed/search-query.mjs) on 20,000
 * synthetic documents, as the RS-38 spike's `--time` mode does, and prints
 * the median and p95 of each case of contract 2, section 9: one, two and
 * three words, a word in every document, a two-letter prefix, a typo and a
 * question. A measurement, not a gate, and not HTTP.
 *
 * DG-601: one run of a case is one whole search, in one service read
 * transaction: the service's own search (session check, role map, scope,
 * ladder, policy step, evidence, hit tags, facets) for a page of 20 over 25
 * real published documents the caller reads, so 25 candidates pass the
 * policy step, with the case's ladder and evidence over the synthetic
 * documents run first in the same transaction, each leg bounded
 * (`boundedLeg`, `tx.bounded`), as the service runs them. The synthetic rows
 * have no revisions the policy could load, so the service's own ladder and
 * evidence legs (over the 25 real documents) are timed and left out: the
 * ladder counts once, the case's. Each case also prints the ladder and
 * evidence alone and the rest of the service's search, and a digest of what
 * it found (the ladder's rows, the evidence rows and the page's documents),
 * which a change that keeps the results keeps. With 15 rounds the p95 is
 * the slowest round.
 *
 *   node scripts/search-timing.mjs postgresql://postgres:x@127.0.0.1:PORT/postgres
 *
 * The URL must name a throwaway PostgreSQL on 127.0.0.1. The script creates
 * its own database there, migrates it, loads the documents with triggers off
 * (`session_replication_role = replica`), times, and drops the database.
 * Environment: ATLAS_TIMING_DOCS (default 20000), ATLAS_TIMING_ROUNDS
 * (default 15), ATLAS_TIMING_KEEP=1 (keep the database and print its name),
 * ATLAS_TIMING_DB=<that name> (time a kept database again, without loading),
 * ATLAS_TIMING_HEAVY=1 (DG-503: pinned parts and one part published
 * HEAVY_PUBLICATIONS times, so the scope's publication bound takes its slow
 * path; it changes the database for good, so time a copy of a kept one),
 * ATLAS_TIMING_LOAD_LIMIT (default 4; DG-601: the 1-minute load average is
 * sampled over the timed cases, and a peak above the limit prints NOT QUIET
 * and exits 4, so its numbers do not judge a target; DG-624: 4, not 3, as
 * this machine idles at 2.87 to 3.0 and the timing's own database and
 * process add about one), ATLAS_TIMING_PROFILE=1
 * (DG-624: where the rest of each case's search goes, statement by
 * statement on the search's own connection, with the program work before
 * each one, as medians over the timed rounds; and a bare round trip,
 * `SELECT 1` on its own connection, as the floor every statement pays).
 *
 * Exit: 0 every case within twice its target, 1 a case over twice its
 * target, 4 not quiet (the load went over the limit while the cases ran).
 */
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import { createManagedReadServices } from "../server/managed/read-services.mjs";
import { indexPublication } from "../server/managed/search-text.mjs";
import {
  EVIDENCE_PARTS,
  OVERFETCH,
  boundedLeg,
  rankedStages,
  evidenceStatement,
  STATEMENT_MS,
} from "../server/managed/search-query.mjs";
import { migrateManaged } from "./migrate-managed.mjs";
import { loadLine, loadWatch } from "./load-watch.mjs";

const COUNT = Number(process.env.ATLAS_TIMING_DOCS ?? 20000);
const ROUNDS = Number(process.env.ATLAS_TIMING_ROUNDS ?? 15);
const WARMUP = 3;
// The case ladder's clock, fixed: its recency term moves the scores with the
// time, and a digest compares rows across rounds and across runs (DG-601).
const LADDER_NOW = "2026-12-19T00:00:00.000Z";
const FOLDERS = 40;
const PARTS = 10;
const BATCH = 250;
const PAGE = 20;
const TARGETS = { words: 20, broad: 80, ladder: 120 };
// The policy fixture's word: in no synthetic document (they hold syllables).
const POLICY_WORD = "quillmarsh";
// DG-503: the heavy fixture's pinned parts, one row in PIN_EVERY pinning
// one, and the publications of the first part: past the closure's node limit
// (1000) times two, so `closureSql`'s publication bound cannot take its
// index lookup and reads every row of the scope.
const HEAVY_PARTS = 20;
const PIN_EVERY = 10;
const HEAVY_PUBLICATIONS = 600;
const HEAVY = process.env.ATLAS_TIMING_HEAVY === "1";
const LOAD_LIMIT = Number(process.env.ATLAS_TIMING_LOAD_LIMIT ?? 4);
const PROFILE = process.env.ATLAS_TIMING_PROFILE === "1";
// DG-624: every statement any connection of this process sends while a
// timed search runs (`statementLog`), only when profiling.
const statements = PROFILE ? statementLog() : null;

const given = process.argv[2] ?? "";
let base;
try {
  base = new URL(given);
} catch {
  base = null;
}
if (
  !base ||
  !/^postgres(?:ql)?:$/.test(base.protocol) ||
  base.hostname !== "127.0.0.1"
) {
  console.error(
    "usage: node scripts/search-timing.mjs postgresql://user:pass@127.0.0.1:PORT/db (a throwaway PostgreSQL)",
  );
  process.exit(2);
}
if (!Number.isInteger(COUNT) || COUNT < 100 || COUNT > 200000)
  throw Error("ATLAS_TIMING_DOCS must be 100 to 200000");
if (!Number.isInteger(ROUNDS) || ROUNDS < 5 || ROUNDS > 1000)
  throw Error("ATLAS_TIMING_ROUNDS must be 5 to 1000");
if (!Number.isFinite(LOAD_LIMIT) || LOAD_LIMIT <= 0)
  throw Error("ATLAS_TIMING_LOAD_LIMIT must be a positive number");
const timedLoad = loadWatch({ limit: LOAD_LIMIT });

// The spike's vocabulary and skewed word draw, deterministic.
const syllables =
  "ba be bi bo bu da de di do du fa fe fi fo ga ge go ha he hi ka ke ki ko la le li lo lu ma me mi mo mu na ne ni no pa pe pi po ra re ri ro sa se si so ta te ti to va ve vi wa we za ze".split(
    " ",
  );
const vocabulary = [
  ...new Set(
    Array.from({ length: 6000 }, (_, i) => {
      let n = i * 7919 + 13,
        text = "";
      for (let k = 0; k < 2 + (i % 3); k += 1) {
        text += syllables[n % syllables.length];
        n = Math.floor(n / syllables.length) + i;
      }
      return text + (i % 7 === 0 ? "s" : "");
    }),
  ),
];
let seed = 12345;
const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const word = () =>
  vocabulary[
    Math.min(
      vocabulary.length - 1,
      Math.floor(vocabulary.length * random() ** 3.2),
    )
  ];
const text = (n) => Array.from({ length: n }, word).join(" ");

// ATLAS_TIMING_DB names a database a kept run loaded (times it again).
const reuse = process.env.ATLAS_TIMING_DB;
if (reuse !== undefined && !/^atlas_search_timing_\d+$/.test(reuse))
  throw Error("ATLAS_TIMING_DB must name a kept timing database");
const keep = process.env.ATLAS_TIMING_KEEP === "1" || reuse !== undefined;
const name = reuse ?? `atlas_search_timing_${process.pid}`;
const admin = new pg.Client({ connectionString: base.href });
await admin.connect();
if (!reuse) await admin.query(`CREATE DATABASE ${name}`);
const url = new URL(base.href);
url.pathname = `/${name}`;
let store;
let db;
try {
  if (!reuse) await migrateManaged({ connectionString: url.href, ssl: false });
  db = new pg.Client({ connectionString: url.href });
  await db.connect();
  let folders;
  if (reuse) {
    // The loaded folders in load order: the first document of each (the
    // policy fixture's folder, created later, comes after them).
    folders = (
      await db.query(
        "SELECT folder_id FROM documents GROUP BY folder_id ORDER BY min(created_at) LIMIT $1",
        [FOLDERS],
      )
    ).rows.map((row) => row.folder_id);
  } else {
    folders = Array.from({ length: FOLDERS }, () => randomUUID());
    const started = performance.now();
    await load(db, folders, randomUUID());
    console.log(
      `loaded ${COUNT} documents, ${COUNT * PARTS} parts in ${((performance.now() - started) / 1000).toFixed(1)} s`,
    );
  }
  if (keep) console.log(`database ${name} kept`);
  const words = await pick(db);
  for (const [label, found] of Object.entries(words))
    console.log(
      `${label} word "${found.word}": in ${found.documents} documents${found.titles ? `, ${found.titles} titles` : ""}`,
    );

  store = createPostgresStore({ connectionString: url.href, ssl: false });
  const policy = await policyFixture(store, db);
  if (PROFILE) {
    // The floor: one statement that does nothing, on a connection of its own.
    const trips = [];
    for (let i = 0; i < 200; i += 1) {
      const from = performance.now();
      await db.query("SELECT 1");
      trips.push(performance.now() - from);
    }
    trips.sort((a, b) => a - b);
    console.log(
      `a bare round trip (SELECT 1, 200 runs): median ${quantile(trips, 0.5).toFixed(3)} ms  p95 ${quantile(trips, 0.95).toFixed(3)} ms`,
    );
  }
  // After the policy fixture: the heavy fixture's publications name a real
  // subject as their author, and a fresh load has none before it.
  if (HEAVY) await heavy(db, folders);
  // The caller reads half of the folders (their publications).
  const scope = {
    drafts: [],
    readable: folders.filter((_, i) => i % 2 === 0),
    unsettled: [],
    actorId: randomUUID(),
  };
  const title = words.title.word;
  // A title holding the title word, the same one on every load (the corpus
  // is seeded, document ids are not): a title that starts with the word
  // first, then by its text. Its first two and all three words.
  const titled = (
    await db.query(
      "SELECT title_text FROM document_search_text WHERE ts_filter(head_tsv, '{a}') @@ plainto_tsquery('simple', $1) ORDER BY title_text NOT LIKE $1 || ' %', title_text LIMIT 1",
      [title],
    )
  ).rows[0].title_text.split(/\s+/);
  const typo = typoOf(words.typo.word);
  const queries = [
    ["one word", title, TARGETS.words],
    ["two words", titled.slice(0, 2).join(" "), TARGETS.words],
    ["three words", titled.slice(0, 3).join(" "), TARGETS.words],
    ["a word in every document", words.common.word, TARGETS.broad],
    [
      "a two-letter prefix",
      words.common.word.slice(0, 2),
      TARGETS.broad,
      { typing: true },
    ],
    ["a typo", typo, TARGETS.ladder],
    [
      "a question",
      `how does ${words.medium.word} relate to ${words.rare.word} and ${title}`,
      TARGETS.ladder,
    ],
  ];
  let over = false;
  const policyAlone = [];
  timedLoad.start();
  for (const [label, query, target, options] of queries) {
    const {
      p50,
      p95,
      ladder50,
      ladder95,
      rest50,
      restMs,
      answer,
      evidence,
      digest: found,
      profiled,
    } = await time(scope, query, options, policy);
    policyAlone.push(...restMs);
    const verdict = p95 > 2 * target ? "OVER 2x" : p95 > target ? "over" : "ok";
    if (p95 > 2 * target) over = true;
    console.log(
      `${label.padEnd(26)} "${query}"  median ${p50.toFixed(1).padStart(6)} ms  p95 ${p95.toFixed(1).padStart(6)} ms  target ${target} ms ${verdict}  (ladder and evidence: median ${ladder50.toFixed(1)}, p95 ${ladder95.toFixed(1)}; the rest: median ${rest50.toFixed(1)})  digest ${found}  stage ${answer.stage}${answer.corrected ? ` (${answer.corrected})` : ""}, ${answer.rows.length} rows, ${evidence} parts, ${answer.statements} statements${answer.capped ? ", capped" : ""}${answer.partial ? ", partial" : ""}`,
    );
    if (PROFILE) printRest(label, profiled);
  }
  const measured = timedLoad.stop();
  policyAlone.sort((a, b) => a - b);
  console.log(
    `the service's search without its ladder and evidence (25 candidates): median ${quantile(policyAlone, 0.5).toFixed(1)} ms  p95 ${quantile(policyAlone, 0.95).toFixed(1)} ms over ${policyAlone.length} runs`,
  );
  console.log(loadLine(measured));
  process.exitCode = !measured.quiet ? 4 : over ? 1 : 0;
} finally {
  timedLoad.stop();
  await store?.close?.();
  await db?.end();
  if (!keep) await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.end();
}

/** 20,000 published documents in FOLDERS folders, PARTS sections each. */
async function load(client, folders, owner) {
  await client.query("SET session_replication_role = replica");
  const day = Date.UTC(2026, 0, 1);
  for (let from = 0; from < COUNT; from += BATCH) {
    const docs = [];
    for (let i = from; i < Math.min(COUNT, from + BATCH); i += 1) {
      const parts = Array.from({ length: PARTS }, (_, p) => ({
        id: `s${p}`,
        label: text(3),
        body: text(60),
      }));
      docs.push({
        id: randomUUID(),
        revision: randomUUID(),
        publication: randomUUID(),
        folder: folders[i % FOLDERS],
        title: text(3),
        at: new Date(day + i * 3600000).toISOString(),
        parts,
      });
    }
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO documents(id,folder_id,owner_id,title,kind,visibility,head_revision_id,publication_id,created_at,updated_at)
       SELECT d.id,d.folder,$4::uuid,d.title,'diagram','shared',d.revision,d.publication,d.at,d.at
       FROM unnest($1::uuid[],$2::uuid[],$3::text[],$5::uuid[],$6::uuid[],$7::timestamptz[]) AS d(id,folder,title,revision,publication,at)`,
      [
        docs.map((d) => d.id),
        docs.map((d) => d.folder),
        docs.map((d) => d.title),
        owner,
        docs.map((d) => d.revision),
        docs.map((d) => d.publication),
        docs.map((d) => d.at),
      ],
    );
    // The vectors as the index writes them: title A, labels B, identifiers C,
    // bodies D. DG-503: with the closure the trigger (off here) gives a row
    // of no pins, computed for its revision; without it DG-500's scope
    // leaves every row out as not yet computed.
    await client.query(
      `INSERT INTO document_search_text(document_id,source,revision_id,closure_revision_id,publication_id,title_text,body_text,extracted,head_tsv,tsv,truncated,updated_at)
       SELECT d.id,'publication',d.revision,d.revision,d.publication,d.title,d.body,true,v.head,v.head||v.bodies,false,d.at
       FROM unnest($1::uuid[],$2::uuid[],$3::uuid[],$4::text[],$5::text[],$6::text[],$7::text[],$8::timestamptz[])
         AS d(id,revision,publication,title,labels,ids,body,at)
       CROSS JOIN LATERAL (SELECT
         setweight(to_tsvector('simple',d.title)||to_tsvector('english',d.title),'A')
         ||setweight(to_tsvector('simple',d.labels)||to_tsvector('english',d.labels),'B')
         ||setweight(to_tsvector('simple',d.ids)||to_tsvector('english',d.ids),'C') AS head,
         setweight(to_tsvector('simple',d.body)||to_tsvector('english',d.body),'D') AS bodies) v`,
      [
        docs.map((d) => d.id),
        docs.map((d) => d.revision),
        docs.map((d) => d.publication),
        docs.map((d) => d.title),
        docs.map((d) => d.parts.map((p) => p.label).join("\n")),
        docs.map((d) => d.parts.map((p) => p.id).join("\n")),
        docs.map((d) => d.parts.map((p) => p.body).join("\n")),
        docs.map((d) => d.at),
      ],
    );
    const rows = docs.flatMap((d) =>
      d.parts.map((p, ordinal) => ({ d, p, ordinal })),
    );
    await client.query(
      `INSERT INTO document_search_parts(document_id,source,ordinal,revision_id,part_type,part_id,label,body,tsv)
       SELECT x.id,'publication',x.ordinal,x.revision,'section',x.part,x.label,x.body,
         setweight(to_tsvector('simple',x.label)||to_tsvector('english',x.label),'B')
         ||setweight(to_tsvector('simple',x.part)||to_tsvector('english',x.part),'C')
         ||setweight(to_tsvector('simple',x.body)||to_tsvector('english',x.body),'D')
       FROM unnest($1::uuid[],$2::int[],$3::uuid[],$4::text[],$5::text[],$6::text[]) AS x(id,ordinal,revision,part,label,body)`,
      [
        rows.map((r) => r.d.id),
        rows.map((r) => r.ordinal),
        rows.map((r) => r.d.revision),
        rows.map((r) => r.p.id),
        rows.map((r) => r.p.label),
        rows.map((r) => r.p.body),
      ],
    );
    await client.query("COMMIT");
  }
  await client.query(
    "INSERT INTO search_lexicon(word) SELECT w FROM unnest($1::text[]) AS w WHERE length(w) BETWEEN 4 AND 40 ON CONFLICT DO NOTHING",
    [vocabulary],
  );
  await client.query("SET session_replication_role = origin");
  await client.query("ANALYZE");
}

/**
 * DG-503: the publication bound's slow path (search-query.mjs, `closureSql`).
 * The first HEAVY_PARTS documents of the readable folders become parts,
 * each with a publication of its revision (so a pin of it is that
 * revision's own publication): one row in PIN_EVERY of the others pins one
 * of them (its closure, as the trigger would store it), and the first part
 * has HEAVY_PUBLICATIONS publications. No row's parts add up past the limit, so no row is left
 * out; only the bound's cost is timed. Once per database, with triggers and
 * keys off as the load is.
 */
async function heavy(client, folders) {
  const most = (
    await client.query(
      "SELECT coalesce(max(number),0)::int AS n FROM publications",
    )
  ).rows[0].n;
  if (most >= HEAVY_PUBLICATIONS) {
    console.log("heavy fixture: already in this database");
    return;
  }
  const readable = folders.filter((_, i) => i % 2 === 0);
  const parts = (
    await client.query(
      "SELECT id, head_revision_id AS revision FROM documents WHERE folder_id=ANY($1::uuid[]) ORDER BY created_at, id LIMIT $2",
      [readable, HEAVY_PARTS],
    )
  ).rows;
  const author = (
    await client.query("SELECT id FROM subjects ORDER BY id LIMIT 1")
  ).rows[0].id;
  await client.query("SET session_replication_role = replica");
  await client.query("BEGIN");
  await client.query(
    `INSERT INTO publications(id,document_id,number,revision_document_id,revision_id,proposal_id,author_id,approver_id,renderer_version)
     SELECT gen_random_uuid(),p.id,n,p.id,p.revision,gen_random_uuid(),$3::uuid,$3::uuid,'timing'
     FROM unnest($1::uuid[],$2::uuid[]) WITH ORDINALITY AS p(id,revision,k)
     CROSS JOIN LATERAL generate_series(1,CASE WHEN p.k=1 THEN $4::int ELSE 1 END) n`,
    [
      parts.map((p) => p.id),
      parts.map((p) => p.revision),
      author,
      HEAVY_PUBLICATIONS,
    ],
  );
  const pinned = await client.query(
    `WITH r AS (SELECT t.document_id, t.source, row_number() OVER (ORDER BY t.document_id) AS i
       FROM document_search_text t JOIN documents d ON d.id=t.document_id
       WHERE d.folder_id=ANY($1::uuid[]) AND NOT t.document_id=ANY($2::uuid[]))
     UPDATE document_search_text t
     SET closure_documents=ARRAY[p.id], closure_revisions=ARRAY[p.revision],
       closure_depth=1, closure_nodes=2
     FROM r, unnest($2::uuid[],$3::uuid[]) WITH ORDINALITY AS p(id,revision,k)
     WHERE t.document_id=r.document_id AND t.source=r.source
       AND r.i % $4 = 0 AND p.k = (r.i / $4) % $5 + 1`,
    [
      folders,
      parts.map((p) => p.id),
      parts.map((p) => p.revision),
      PIN_EVERY,
      parts.length,
    ],
  );
  await client.query("COMMIT");
  await client.query("SET session_replication_role = origin");
  await client.query("ANALYZE");
  console.log(
    `heavy fixture: ${pinned.rowCount} rows pin ${parts.length} parts, one part published ${HEAVY_PUBLICATIONS} times`,
  );
}

/** The words timed: one in some titles, and a rare, medium and common one. */
async function pick(client) {
  const holds = async (sql, candidate) =>
    (await client.query(sql, [candidate])).rows[0].n;
  const anywhere =
    "SELECT count(*)::int AS n FROM document_search_text WHERE tsv @@ plainto_tsquery('simple', $1)";
  const inTitle =
    "SELECT count(*)::int AS n FROM document_search_text WHERE ts_filter(head_tsv, '{a}') @@ plainto_tsquery('simple', $1)";
  const find = async (sql, low, high, list) => {
    for (const candidate of list) {
      const n = await holds(sql, candidate);
      if (n >= low && n <= high) return { word: candidate, documents: n };
    }
    throw Error(`no word in ${low} to ${high} documents`);
  };
  const titleWord = async () => {
    for (const candidate of vocabulary) {
      const titles = await holds(inTitle, candidate);
      if (titles < COUNT * 0.001) continue;
      const n = await holds(anywhere, candidate);
      if (n <= COUNT * 0.15) return { word: candidate, documents: n, titles };
    }
    throw Error("no title word");
  };
  return {
    // A word some titles hold that is not common elsewhere.
    title: await titleWord(),
    rare: await find(
      anywhere,
      1,
      Math.max(80, COUNT * 0.04),
      vocabulary.toReversed(),
    ),
    medium: await find(anywhere, COUNT * 0.05, COUNT * 0.15, vocabulary),
    // No upper bound: the policy fixture's documents may hold it too, and
    // a fresh load and a reuse must time the same word.
    common: await find(anywhere, COUNT * 0.9, Infinity, vocabulary),
    // A word of six or more letters some documents hold, to misspell.
    typo: await find(
      anywhere,
      Math.max(5, COUNT * 0.001),
      COUNT * 0.15,
      vocabulary.filter((w) => w.length >= 6),
    ),
  };
}

/** The word with its last letter changed into one no word of the vocabulary has there. */
function typoOf(word) {
  const known = new Set(vocabulary);
  for (const letter of "xqjy") {
    const wrong = word.slice(0, -1) + letter;
    if (!known.has(wrong)) return wrong;
  }
  throw Error(`no typo of ${word}`);
}

/**
 * The policy step's fixture: a caller who reads one real folder, and 20
 * plus OVERFETCH real published documents in it whose title holds
 * POLICY_WORD (created through the store, as the service writes them).
 * Created once per database: a kept database's run asks as the same
 * caller again (a new session), so the database a later run times is the
 * one an earlier run timed (one fixture folder, 25 fixture documents).
 */
async function policyFixture(target, client) {
  const now = Date.now();
  await client.query(
    "UPDATE search_index_state SET parts_built_at=coalesce(parts_built_at, now()) WHERE singleton",
  );
  const kept = (
    await client.query(
      "SELECT g.tenant_id, g.object_id, s.display_name FROM folder_grants g JOIN folders f ON f.id=g.folder_id JOIN subjects s ON s.tenant_id=g.tenant_id AND s.object_id=g.object_id WHERE f.name LIKE 'timing-%' AND g.role='reader'",
    )
  ).rows;
  if (kept.length > 1) throw Error("policy fixture: more than one, reload");
  const tenantId = kept[0]?.tenant_id ?? randomUUID();
  const person = async (displayName, objectId = randomUUID()) => {
    const subject = await target.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId, displayName }),
    );
    const session = await target.transaction((tx) =>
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
      expiresAt: now + 3600000,
      writableUntil: now + 3600000,
      identityVersion: "1",
      sessionId: session.id,
      sessionVersion: String(session.version),
    };
  };
  if (kept.length) {
    const reader = await person(kept[0].display_name, kept[0].object_id);
    return policyAsk(target, tenantId, reader);
  }
  const owner = await person("Owner"),
    reader = await person("Reader");
  const audit = () => ({
    actorId: owner.id,
    action: "search-timing.fixture",
    requestId: randomUUID(),
  });
  const folder = await target.transaction(
    async (tx) => {
      const f = await tx.folders.create({
        name: `timing-${randomUUID()}`,
        ownerIds: [owner.id],
        accessMode: "restricted",
        audit: audit(),
      });
      for (const [who, role] of [
        [owner, "folder-owner"],
        [reader, "reader"],
      ])
        await tx.grants.add({
          folderId: f.id,
          tenantId,
          principalType: "user",
          objectId: who.objectId,
          role,
        });
      return f;
    },
    { policyMutation: true },
  );
  for (let i = 0; i < PAGE + OVERFETCH; i += 1) {
    const title = `${POLICY_WORD} ${text(2)} ${i}`;
    const source = Buffer.from(
      `diagram: "1"\ntitle: ${title}\nnodes:\n  - id: n${i}\n    title: ${POLICY_WORD} node\n    description: ${text(12)}\n`,
    );
    await target.transaction(async (tx) => {
      const created = await tx.documents.createWithRevision({
        folderId: folder.id,
        ownerId: owner.id,
        title,
        kind: "diagram",
        visibility: "shared",
        revision: {
          sourceBytes: source,
          actorId: owner.id,
          valid: true,
          schemaVersion: "1",
          rendererVersion: "timing",
        },
        audit: audit(),
      });
      const id = created.document?.id ?? created.id;
      const { head_revision_id: revision } = (
        await tx.query("SELECT head_revision_id FROM documents WHERE id=$1", [
          id,
        ])
      ).rows[0];
      const proposal = await tx.proposals.insert({
        tenantId,
        targetDocumentId: id,
        submittedDocumentId: id,
        submittedRevisionId: revision,
        expectedPublicationId: null,
        authorId: owner.id,
        submittedTitle: title,
        submittedKind: "diagram",
        submissionSummary: "Timing",
        audit: audit(),
      });
      await tx.query(
        "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
        [proposal.id, owner.id],
      );
      await tx.audit.append({
        ...audit(),
        resourceId: proposal.id,
        resourceVersion: "2",
      });
      const publication = await tx.publications.insert({
        tenantId,
        documentId: id,
        number: 1,
        revisionDocumentId: id,
        revisionId: revision,
        proposalId: proposal.id,
        authorId: owner.id,
        approverId: owner.id,
        rendererVersion: "timing",
        audit: audit(),
      });
      await tx.query(
        "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
        [id, publication.id],
      );
      await tx.audit.append({
        ...audit(),
        resourceId: id,
        resourceVersion: (await tx.documents.get(id)).version,
      });
      await indexPublication(tx, id, publication.id);
    });
  }
  return policyAsk(target, tenantId, reader);
}

/**
 * DG-601: `target` with its next read armed: `arm(before)` makes the next
 * `read` run `before(tx)` first in its transaction and time every bounded
 * leg after it (`ownMs`), so a whole search counts its case's legs and
 * leaves out the service's own over the policy fixture. Every other read
 * (the comment search aside, a later ask) is the store's own.
 */
function oneTransaction(target) {
  let armed = null;
  const shell = Object.create(target);
  shell.read = (fn, options) => {
    const hook = armed;
    armed = null;
    if (!hook) return target.read(fn, options);
    return target.read(async (tx) => {
      hook.ownMs = 0;
      statements?.phase("case");
      try {
        hook.result = await hook.before(tx);
      } finally {
        statements?.phase("service");
      }
      hook.ownFrom = performance.now();
      const bounded = tx.bounded;
      tx.bounded = async (ms, work) => {
        const started = performance.now();
        statements?.phase("own");
        try {
          return await bounded.call(tx, ms, work);
        } finally {
          statements?.phase("service");
          hook.ownMs += performance.now() - started;
        }
      };
      try {
        return await fn(tx);
      } finally {
        tx.bounded = bounded;
      }
    }, options);
  };
  return {
    shell,
    arm(before) {
      armed = { before, ownMs: 0, result: undefined };
      return armed;
    },
  };
}

/**
 * The policy fixture's search: its caller's first page of POLICY_WORD,
 * `ask(before)` with the case's legs `before` it in its transaction.
 */
async function policyAsk(target, tenantId, reader) {
  const engine = await import("../.managed/content-engine.mjs");
  const { shell, arm } = oneTransaction(target);
  const reads = createManagedReadServices({
    store: shell,
    tenantId,
    loadEngine: () => engine,
  });
  const search = () =>
    reads.search({
      actor: reader,
      query: POLICY_WORD,
      ranked: true,
      position: null,
      limit: PAGE,
    });
  const ask = async (before) => {
    if (!before) return search();
    const hook = arm(before);
    const page = await search();
    return { page, hook };
  };
  const first = await ask();
  if (first.items.length !== PAGE || first.stage !== "all")
    throw Error(
      `policy fixture: ${first.items.length} hits, stage ${first.stage}`,
    );
  return ask;
}

/**
 * DG-624: a log of the statements every pg client of this process sends
 * (the store's pools make theirs from `pg.Client` too) between `begin()` and
 * `end()`: who sent it, its text, when it was sent and answered, and the
 * phase of the timed search it was sent in (`case` for the case's legs,
 * `own` for the service's own bounded legs, `service` for the rest).
 */
function statementLog() {
  const send = pg.Client.prototype.query;
  let entries = null,
    current = "service";
  pg.Client.prototype.query = function (config, values, callback) {
    if (
      !entries ||
      typeof callback === "function" ||
      typeof values === "function"
    )
      return send.call(this, config, values, callback);
    const entry = {
      client: this,
      text: typeof config === "string" ? config : (config?.text ?? ""),
      phase: current,
      start: performance.now(),
      end: NaN,
    };
    entries.push(entry);
    const answer = send.call(this, config, values);
    if (typeof answer?.then !== "function") return answer;
    return answer.then(
      (result) => {
        entry.end = performance.now();
        return result;
      },
      (error) => {
        entry.end = performance.now();
        throw error;
      },
    );
  };
  return {
    phase(name) {
      current = name;
    },
    begin() {
      entries = [];
      current = "service";
    },
    end() {
      const taken = entries;
      entries = null;
      return taken;
    },
  };
}

/** A statement's text as one short line, its values left out. */
function statementLabel(text) {
  return text.replace(/\s+/g, " ").trim().slice(0, 88);
}

/**
 * DG-624: one round's rest, from its statement log (`entries`) and the
 * round's start and end: each statement the search's own connection sent
 * outside the case's legs and the service's own bounded legs, with the
 * program work before it (since the connection's previous statement
 * answered, or since the round started), the work after its last
 * statement, and the statements of the other connections (the comment
 * search, DG-216) as one span. The case's legs and each run of the
 * service's own bounded legs stand in the list as one marker each (their
 * statements counted, their time left out), so the steps between them are
 * placed: before the case's legs the transaction's start; between them and
 * the service's first own leg the session check, the index check and the
 * role map; between the ladder's legs and the evidence's the policy step;
 * after the evidence the page's hits, their tags and the commit.
 */
function restOf(entries, start, end) {
  const own = entries.find((e) => e.phase === "case")?.client;
  const mine = entries.filter((e) => e.client === own);
  const others = entries.filter((e) => e.client !== own);
  const steps = [];
  let previous = start;
  for (const e of mine) {
    if (e.phase === "service")
      steps.push({
        label: statementLabel(e.text),
        ms: e.end - e.start,
        before: e.start - previous,
      });
    else {
      const last = steps.at(-1);
      if (last?.marker === e.phase) last.count += 1;
      else steps.push({ marker: e.phase, count: 1, label: `[${e.phase}]` });
    }
    previous = e.end;
  }
  return {
    steps,
    after: end - previous,
    others: others.length
      ? {
          count: others.length,
          from: Math.min(...others.map((e) => e.start)) - start,
          to: Math.max(...others.map((e) => e.end)) - start,
        }
      : null,
  };
}

/** What a marker of `restOf` stands for, as the profile prints it. */
const MARKERS = {
  case: "the case's ladder and evidence (timed apart)",
  own: "the service's own bounded leg over the 25 documents (left out)",
};

/** The medians of the timed rounds' rests (`restOf`), printed as a table. */
function printRest(label, rounds) {
  const median = (values) =>
    quantile(
      values.toSorted((a, b) => a - b),
      0.5,
    );
  const shape = rounds[0].steps.map((s) => s.label).join("\n");
  const alike = rounds.filter(
    (r) => r.steps.map((s) => s.label).join("\n") === shape,
  );
  const counted = rounds[0].steps.filter((s) => !s.marker).length;
  console.log(
    `  profile of "${label}": the rest, ${counted} statements on the search's connection, medians of ${alike.length} of ${rounds.length} rounds with the same statements`,
  );
  let statementsMs = 0,
    workMs = 0;
  rounds[0].steps.forEach((step, i) => {
    if (step.marker) {
      console.log(
        `    --  ${MARKERS[step.marker] ?? step.marker}: ${step.count} statements`,
      );
      return;
    }
    const ms = median(alike.map((r) => r.steps[i].ms));
    const before = median(alike.map((r) => r.steps[i].before));
    statementsMs += ms;
    workMs += before;
    console.log(
      `    ${String(i + 1).padStart(2)}  work before ${before.toFixed(2).padStart(6)} ms  statement ${ms.toFixed(2).padStart(6)} ms  ${step.label}`,
    );
  });
  const after = median(alike.map((r) => r.after));
  const others = alike.filter((r) => r.others);
  console.log(
    `    statements ${statementsMs.toFixed(2)} ms, work between them ${workMs.toFixed(2)} ms, after the last ${after.toFixed(2)} ms (sums of medians)` +
      (others.length
        ? `; other connections: ${median(others.map((r) => r.others.count))} statements from ${median(others.map((r) => r.others.from)).toFixed(2)} to ${median(others.map((r) => r.others.to)).toFixed(2)} ms into the round`
        : ""),
  );
}

/** The `q` quantile of ascending `sorted` (the nearest rank). */
function quantile(sorted, q) {
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}

/**
 * The case's ladder, then the evidence of its page, each leg bounded in a
 * savepoint, in the whole search's read transaction (`tx`).
 */
async function caseLegs(tx, scope, query, { typing = false } = {}) {
  // The service's own leg (read-services.mjs, `rankedSearch`).
  const leg = boundedLeg(tx);
  const answer = await rankedStages({
    leg,
    words: query.split(/\s+/),
    typing,
    mode: "all",
    literal: false,
    scope,
    filters: {},
    position: null,
    size: PAGE,
    now: LADDER_NOW,
  });
  let evidence = [];
  const hits = answer.rows.slice(0, PAGE).map((row) => ({
    id: row.document_id,
    source: row.source,
    revisionId: row.revision_id,
  }));
  if (hits.length && answer.q)
    await leg(STATEMENT_MS, async (send) => {
      evidence = (await send(...evidenceStatement(hits, answer.q.any))).rows;
    });
  return { answer, evidence };
}

/** What a case found, as a short digest: equal before and after a change. */
function digest(answer, evidence, page) {
  const plain = (rows) =>
    rows.map((row) =>
      Object.fromEntries(
        Object.entries(row)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]),
      ),
    );
  return createHash("sha256")
    .update(
      JSON.stringify({
        rows: plain(answer.rows),
        stage: answer.stage,
        corrected: answer.corrected ?? null,
        evidence: plain(evidence),
        page: page.items.map((item) => item.id),
      }),
    )
    .digest("hex")
    .slice(0, 12);
}

async function time(scope, query, options, ask) {
  const samples = [],
    ladderMs = [],
    restMs = [],
    profiled = [];
  let last, sum;
  for (let i = 0; i < WARMUP + ROUNDS; i += 1) {
    let legsMs = 0;
    statements?.begin();
    const start = performance.now();
    const { page, hook } = await ask(async (tx) => {
      const from = performance.now();
      const done = await caseLegs(tx, scope, query, options);
      legsMs = performance.now() - from;
      return done;
    });
    const ended = performance.now();
    const log = statements?.end();
    if (log && i >= WARMUP) profiled.push(restOf(log, start, ended));
    const whole = ended - start - hook.ownMs;
    const found = digest(hook.result.answer, hook.result.evidence, page);
    if (sum !== undefined && found !== sum)
      throw Error(`${query}: a different answer in round ${i}`);
    sum = found;
    last = hook.result;
    if (i >= WARMUP) {
      samples.push(whole);
      ladderMs.push(legsMs);
      restMs.push(whole - legsMs);
    }
  }
  samples.sort((a, b) => a - b);
  const ladder = ladderMs.toSorted((a, b) => a - b);
  const rest = restMs.toSorted((a, b) => a - b);
  if (last.evidence.length > PAGE * EVIDENCE_PARTS)
    throw Error("evidence overflow");
  return {
    p50: quantile(samples, 0.5),
    p95: quantile(samples, 0.95),
    ladder50: quantile(ladder, 0.5),
    ladder95: quantile(ladder, 0.95),
    rest50: quantile(rest, 0.5),
    restMs,
    answer: last.answer,
    evidence: last.evidence.length,
    digest: sum,
    profiled,
  };
}
