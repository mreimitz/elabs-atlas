/**
 * DG-245: the search index's text. `searchIndexText` (src/spec/search-fields.ts) folds exactly
 * the fields `matchDocumentText` matches besides the title, so a folded query word occurs in the
 * stored text (folded title, separator, body) exactly when the matcher matches it, for every
 * kind of source (diagram YAML, nested boxes, Markdown, broken YAML). `searchTextOf`
 * (server/managed/search-text.mjs) never throws: without the engine it returns the lower-cased
 * title only, unextracted, and logs no user text; text PostgreSQL cannot store is made storable.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  searchTextOf,
  useSearchTextEngine,
  useSearchTextLogger,
} from "../../server/managed/search-text.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const spec = (
  await runnerImport(`${root}/src/spec/search-fields.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const SOURCES = {
  diagram: [
    'diagram: "1"',
    "title: Lakehouse",
    "description: Café data lands in S3",
    "nodes:",
    "  - id: orders-db",
    "    ref: catalog/aws/databases/rds",
    "    title: Orders Warehouse",
    "    subtitle: Primäry",
    "    icon: database",
    "  - id: zone",
    "    title: Zone",
    "    children:",
    "      - id: inner-etl",
    "        title: Nightly Löader",
    "        description: Moves rows",
    "        component: ws/components/shared-etl",
    "",
  ].join("\n"),
  markdown: "# Runbook\n\nThe warehouse restarts at night.\n",
  broken: "nodes: [\n  - id: x\n",
  empty: "",
};
const QUERIES = [
  "cafe",
  "CAFÉ",
  "rehou",
  "warehouse orders",
  "primary",
  "loader",
  "löader",
  "inner-etl",
  "shared-etl",
  "databases/rds",
  "database",
  "moves rows",
  "runbook",
  "restarts",
  "lakehouse",
  "zone",
  "kiosk",
  "nothing-here",
  "ops",
];
const TITLES = ["Kiosk Ops", "Ünïcode Café", "Runbook"];

test("the index text matches a query exactly when the matcher does", () => {
  for (const [kind, text] of Object.entries(SOURCES))
    for (const title of TITLES) {
      const stored = `${spec.normalizeText(title)}${spec.SEARCH_INDEX_SEPARATOR}${spec.searchIndexText(text)}`;
      for (const query of QUERIES) {
        const matcher = spec.matchDocumentText({ title, text, query }) !== null;
        const index = spec
          .queryWords(query)
          .every((word) => stored.includes(word));
        assert.equal(index, matcher, `${kind} "${title}" "${query}"`);
      }
    }
  // The body holds only the fields, folded, one per line.
  assert.equal(
    spec.searchIndexText(SOURCES.diagram).split("\n").includes("primary"),
    true,
  );
  assert.doesNotMatch(spec.searchIndexText(SOURCES.diagram), /nodes:|title:/);
});

test("searchTextOf folds, never throws, and stores only storable text", async (t) => {
  const logged = [];
  useSearchTextLogger((entry) => logged.push(entry));
  t.after(() => {
    useSearchTextLogger((entry) => console.log(JSON.stringify(entry)));
    useSearchTextEngine(() => import("../../.managed/content-engine.mjs"));
  });
  useSearchTextEngine(async () => spec);
  const bytes = new TextEncoder().encode(SOURCES.diagram);
  assert.deepEqual(await searchTextOf("Ünïcode Café", bytes), {
    titleText: "unicode cafe",
    bodyText: spec.searchIndexText(SOURCES.diagram),
    extracted: true,
  });
  assert.deepEqual(await searchTextOf("Café", null), {
    titleText: "cafe",
    bodyText: null,
    extracted: true,
  });
  // A NUL becomes the separator and a lone surrogate U+FFFD.
  const odd = await searchTextOf("a\0b\uD800", null);
  assert.equal(odd.titleText, "a\nb�");
  assert.deepEqual(logged, []);

  // Without the engine: the lower-cased title, an empty body, unextracted.
  useSearchTextEngine(() => Promise.reject(new Error("no engine")));
  assert.deepEqual(
    await searchTextOf("Secret Café", bytes, {
      documentId: "d",
      revisionId: "r",
    }),
    { titleText: "secret café", bodyText: "", extracted: false },
  );
  assert.equal(logged.length, 1);
  assert.deepEqual(Object.keys(logged[0]).sort(), [
    "documentId",
    "event",
    "level",
    "reason",
    "revisionId",
  ]);
  assert.doesNotMatch(JSON.stringify(logged[0]), /Secret|Café|Lakehouse/);
  // An engine without the search functions counts as missing.
  useSearchTextEngine(async () => ({}));
  assert.equal((await searchTextOf("X", null)).extracted, false);
  // Bytes that are not UTF-8 never fail the caller.
  useSearchTextEngine(async () => spec);
  assert.equal(
    (await searchTextOf("X", new Uint8Array([0xff, 0xfe]))).extracted,
    false,
  );
});
