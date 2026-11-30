/**
 * RS-38: runs the reference rules (search-reference.mjs) against the
 * fixtures in tests/fixtures/search/ on a PostgreSQL engine, then times the
 * ranked query on a generated corpus.
 *
 *   node scripts/spikes/rs38/ranking-proof.mjs            # fixtures only
 *   node scripts/spikes/rs38/ranking-proof.mjs --time     # plus timings
 *
 * Engine: `ATLAS_SPIKE_DB_URL` (an empty PostgreSQL database that allows
 * pg_trgm; the spike creates and drops its own schema `rs38`), else PGlite
 * (PostgreSQL compiled to WebAssembly) when `@electric-sql/pglite` can be
 * imported. Writes nothing outside that database. Exit 1 when a case fails.
 */
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import {
  SCHEMA,
  indexSource,
  search,
  searchParts,
} from "./search-reference.mjs";

const here = new URL(".", import.meta.url);
const fixture = (name) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../tests/fixtures/search/${name}`, here),
      "utf8",
    ),
  );
const LANGUAGE = process.env.ATLAS_SPIKE_LANGUAGE ?? "english";

async function connect() {
  if (process.env.ATLAS_SPIKE_DB_URL) {
    const { default: pg } = await import("pg");
    const client = new pg.Client({
      connectionString: process.env.ATLAS_SPIKE_DB_URL,
    });
    await client.connect();
    await client.query(
      "DROP SCHEMA IF EXISTS rs38 CASCADE; CREATE SCHEMA rs38",
    );
    // pg_trgm may already live in another schema (Atlas keeps it in `extensions`).
    const trgm = await client.query(
      "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'",
    );
    const path = ["rs38", "public", ...trgm.rows.map((row) => row.nspname)];
    await client.query(
      `SET search_path TO ${path.map((name) => `"${name}"`).join(", ")}`,
    );
    return {
      name: (await client.query("SELECT version() AS v")).rows[0].v,
      query: (sql, params) => client.query(sql, params),
      exec: (sql) => client.query(sql),
      close: async () => {
        await client.query("DROP SCHEMA IF EXISTS rs38 CASCADE");
        await client.end();
      },
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
  const db = new PGlite({ extensions: { pg_trgm } });
  return {
    name: (await db.query("SELECT version() AS v")).rows[0].v,
    query: (sql, params) => db.query(sql, params),
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
  };
}

async function load(db, corpus) {
  for (const doc of corpus.documents) {
    await db.query(
      "INSERT INTO documents(id,kind,folder_id,title,updated_at,published) VALUES($1,$2,$3,$4,$5,$6)",
      [
        doc.id,
        doc.kind,
        doc.folder,
        doc.title,
        doc.updatedAt,
        Boolean(doc.publication),
      ],
    );
    // A published document's head equals its publication unless the fixture says otherwise.
    await indexSource(db, LANGUAGE, doc, "head", doc.head ?? doc.publication);
    if (doc.publication)
      await indexSource(db, LANGUAGE, doc, "publication", doc.publication);
  }
}

function scopeOf(corpus) {
  const of = (scope) =>
    Object.entries(corpus.folders)
      .filter(([, folder]) => folder.scope === scope)
      .map(([id]) => id);
  return { drafts: of("drafts"), readable: of("readable") };
}

function check(testCase, result) {
  const { expect } = testCase;
  const ids = result.hits.map((hit) => hit.document_id);
  const problems = [];
  const fail = (text) => problems.push(text);
  if (expect.parts !== undefined) {
    const first = result.hits[0];
    const got = first ? `${first.document_id}#${first.part_id}` : "(none)";
    if (got !== expect.parts)
      fail(`first part ${got}, expected ${expect.parts}`);
    return problems;
  }
  if (expect.stage !== undefined && result.stage !== expect.stage)
    fail(`stage ${result.stage}, expected ${expect.stage}`);
  if (expect.corrected !== undefined && result.corrected !== expect.corrected)
    fail(`corrected ${result.corrected}, expected ${expect.corrected}`);
  if (expect.count !== undefined && ids.length !== expect.count)
    fail(`${ids.length} hits, expected ${expect.count}`);
  if (expect.top !== undefined && ids[0] !== expect.top)
    fail(
      `top ${ids[0] ?? "(none)"}, expected ${expect.top} (got ${ids.join(",")})`,
    );
  for (const id of expect.contains ?? [])
    if (!ids.includes(id)) fail(`missing ${id} (got ${ids.join(",")})`);
  for (const id of expect.absent ?? [])
    if (ids.includes(id)) fail(`${id} must not be found`);
  if (expect.order) {
    const at = expect.order.map((id) => ids.indexOf(id));
    if (at.some((i) => i < 0) || at.some((i, n) => n > 0 && i <= at[n - 1]))
      fail(`order ${ids.join(",")}, expected ${expect.order.join(" < ")}`);
  }
  for (const [id, part] of Object.entries(expect.bestPart ?? {})) {
    const got = result.hits.find((hit) => hit.document_id === id)?.parts?.[0]
      ?.part_id;
    if (got !== part)
      fail(`best part of ${id} is ${got ?? "(none)"}, expected ${part}`);
  }
  return problems;
}

/**
 * A generated corpus for timing: `count` documents of ten parts each (three
 * title words, three label words and sixty body words per part), words drawn
 * from 6,000 syllable words with a steep frequency curve, so that some words
 * are in every document and some in a few.
 */
async function generate(db, count) {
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
  await db.query("BEGIN");
  for (let i = 0; i < count; i += 1) {
    const doc = { id: `g${i}`, title: text(3) };
    await db.query(
      "INSERT INTO documents(id,kind,folder_id,title,updated_at,published) VALUES($1,'doc',$2,$3,$4,true)",
      [
        doc.id,
        `f${i % 40}`,
        doc.title,
        new Date(Date.UTC(2026, 0, 1) + i * 3600000).toISOString(),
      ],
    );
    await indexSource(
      db,
      LANGUAGE,
      doc,
      "publication",
      Array.from({ length: 10 }, (_, p) => ({
        type: "section",
        id: `s${p}`,
        label: text(3),
        body: text(60),
      })),
    );
  }
  await db.query("COMMIT");
  await db.exec("ANALYZE");
  const holds = async (candidate) =>
    (
      await db.query(
        "SELECT count(*)::int AS n FROM document_search_text WHERE tsv @@ plainto_tsquery('simple', $1)",
        [candidate],
      )
    ).rows[0].n;
  const pick = async (low, high, list) => {
    for (const candidate of list) {
      const n = await holds(candidate);
      if (n >= low && n <= high) return { word: candidate, documents: n };
    }
    throw Error(`no word in ${low} to ${high} documents`);
  };
  return {
    rare: await pick(1, Math.max(80, count * 0.04), vocabulary.toReversed()),
    medium: await pick(count * 0.05, count * 0.15, vocabulary),
    common: await pick(count * 0.9, count, vocabulary),
  };
}

const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
async function time(run, rounds = 15) {
  const samples = [];
  let result;
  for (let i = 0; i < rounds; i += 1) {
    const start = performance.now();
    result = await run();
    samples.push(performance.now() - start);
  }
  return { ms: median(samples), result };
}

const db = await connect();
console.log(`engine: ${db.name}`);
console.log(`language: ${LANGUAGE}`);
await db.exec(SCHEMA);
const corpus = fixture("corpus.json");
const { cases } = fixture("cases.json");
await load(db, corpus);
const scope = scopeOf(corpus);
let failed = 0;
for (const testCase of cases) {
  const input = { ...testCase.input, now: corpus.now };
  const result =
    input.objective === "reference"
      ? await searchParts(db, LANGUAGE, scope, input)
      : await search(db, LANGUAGE, scope, input);
  const problems = check(testCase, result);
  if (problems.length) failed += 1;
  console.log(
    `${problems.length ? "FAIL" : "ok  "} ${testCase.name}${problems.length ? `: ${problems.join("; ")}` : ""}`,
  );
}
console.log(`${cases.length - failed} of ${cases.length} cases pass`);

if (process.argv.includes("--time")) {
  const count = Number(process.env.ATLAS_SPIKE_DOCS ?? 5000);
  const started = performance.now();
  const words = await generate(db, count);
  console.log(
    `generated ${count} documents, ${count * 10} parts in ${((performance.now() - started) / 1000).toFixed(1)} s`,
  );
  for (const [name, found] of Object.entries(words))
    console.log(`${name} word: in ${found.documents} documents`);
  // The caller reads half of the folders.
  const half = {
    drafts: [],
    readable: Array.from({ length: 20 }, (_, i) => `f${i * 2}`),
  };
  const { rare, medium, common } = Object.fromEntries(
    Object.entries(words).map(([name, found]) => [name, found.word]),
  );
  for (const [label, query] of [
    ["medium word", medium],
    ["two words", `${common} ${medium}`],
    ["three words", `${common} ${medium} ${rare}`],
    ["rare word", rare],
    ["common word", common],
    ["prefix, 2 letters", common.slice(0, 2)],
    ["typo", `${rare.slice(0, -1)}x`],
    ["question", `how does ${common} work with ${medium} and ${rare}`],
  ]) {
    const { ms, result } = await time(() =>
      search(db, LANGUAGE, half, { query, now: corpus.now, limit: 20 }),
    );
    console.log(
      `${label.padEnd(18)} ${ms.toFixed(1).padStart(7)} ms  ${String(result.hits.length).padStart(2)} hits  stage ${result.stage}${result.capped ? ", capped" : ""}`,
    );
  }
}
await db.close();
process.exit(failed ? 1 : 0);
