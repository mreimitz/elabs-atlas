// DG-593: in `table_links` an entry under a table's own store, or under a fixed copy of a whole
// table, is a link of that row. An entry under a copy of plain values (kind `source` or `numbers`)
// is no link: it names a row that the value was worked out with. Whoever reads the table has to
// know which of them it gets. This is the list of everybody who does; a new one fails here until
// it is added with its reason.
// It checks mentions and kind checks only: how often each one names the table, and that a reader
// marked KNOWS without a reason asks for the kind. Whether a reason given here is true, for OWN as
// well, it cannot see. What a reader does is proven in table-cell-origins.test.mjs only for those
// that skip origins.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** It gets links only, for this reason: the store it asks for is a table's own, or a whole copy. */
const OWN = (why, n = 1) => ({ why, n });
/** It gets both and tells them apart: with `holdsOrigins`, the kinds, or for this reason. */
const KNOWS = (why = null, n = 1) => ({ why, n, knows: true });
/** It names the table and reads no entry. */
const NONE = (why, n = 1) => ({ why, n });

/** Every reader by the function it is in; `n` is how often that one names the table. */
const READERS = {
  // The migrations' functions as they are by now.
  "sql empty_copied_cells": KNOWS(null, 2),
  "sql erase_table_rows": KNOWS(null, 2),
  "sql reapply_table_erasures": KNOWS(null, 3),
  "sql drop_table_copies": OWN("the entries of a copy go with the whole copy"),
  "sql drop_import_rows": OWN(
    "the links of rows that wait in an import go with them",
    2,
  ),
  "server/managed/migrations/149-table-row-store.sql": NONE("makes it", 2),
  "server/managed/migrations/171-table-links-back.sql": NONE("an index"),
  "infra/azure/sql/20-runtime-grants.sql": NONE("a grant"),
  "infra/azure/sql/30-backup-role.sql": NONE("a grant"),

  // The rows of a table and what is said of a row that others link to.
  "server/managed/table-rows.mjs viaSql": OWN(
    "the shown table's own rows, or those of a live table that links to it (viaOf answers null for a copy)",
    2,
  ),
  "server/managed/table-rows.mjs linkSql": OWN("the rows being written", 2),
  "server/managed/table-rows.mjs emptyCopiedCells": KNOWS(),
  "server/managed/table-rows.mjs deleteRows": KNOWS(null, 3),
  "server/managed/table-rows.mjs countErasure": KNOWS(),
  "server/managed/table-rows.mjs removeColumnCells": OWN("the table's own"),
  "server/managed/table-rows.mjs linkingRows": OWN(
    "a link column of the table that is added up; a copy of plain values has none",
  ),
  "server/managed/table-rows.mjs rowsLinkingTo": OWN(
    "a link column of a table that rowsNaming found",
  ),
  "server/managed/table-rows.mjs rowsNaming": KNOWS(),
  "server/managed/table-rows.mjs convertColumnCells": OWN("the table's own", 2),
  "server/managed/table-rows.mjs addWaitingRows": OWN(
    "writes links between the rows of one import (kind `import`)",
  ),
  "server/managed/table-rows.mjs copyRows": OWN(
    "a private copy of a table is made from its own rows",
    3,
  ),
  "server/managed/table-trash.mjs LINKS_SQL": OWN("the table that is read"),
  "server/managed/table-downloads.mjs withoutPrivateNames": OWN(
    "the table in the file",
  ),
  "server/managed/table-internal-columns.mjs namesPrivate": KNOWS(),

  // What a table in Public or a chart shows.
  "server/managed/table-links.mjs keptOrigins": KNOWS(
    "asked only for a copy of plain values, to carry its origins on",
  ),
  "server/managed/table-publishing.mjs usedRows": OWN(
    "the table that is sent, or the whole copy it is read from",
  ),
  "server/managed/table-publishing.mjs copyTable": OWN(
    "the links of a whole table go into its copy",
    2,
  ),
  "server/managed/table-publishing.mjs addOrigins": KNOWS("writes origins"),
  "server/managed/table-publishing.mjs originStoresOf": KNOWS(
    "asked only for copies of plain values, for the tables to hold",
  ),
  "server/managed/table-publishing.mjs exposed": KNOWS(
    "counts the origins one copy of plain values has",
  ),

  // The nightly dump of the rows, its restore and the purge.
  "server/managed/table-rows-dump.mjs writeTableRowsDump": KNOWS(
    "carries every entry as it is, with the kind of its store",
  ),
  "scripts/restore-table-rows.mjs INSERT_LINKS": KNOWS(
    "puts every entry back as it was",
  ),
  "scripts/restore-table-rows.mjs lockCopies": KNOWS(),
  "scripts/restore-table-rows.mjs dropLeftRows": KNOWS(
    "cuts all a row of a copy has, whatever it is, with the row",
  ),
  "scripts/restore-table-rows.mjs emptyLostCells": KNOWS(
    "called only for copies of plain values (`lost`)",
    2,
  ),
  "server/managed/content-coverage.mjs TABLE_COVERAGE":
    NONE("a list of tables"),
  "server/managed/trash-purge.mjs PURGE_FOREIGN_KEYS": KNOWS(
    "both go with either store, and no cell is changed",
    2,
  ),
  "server/managed/trash-purge.mjs copiesKept": KNOWS(null, 2),

  // Measurements against a database of their own.
  "scripts/table-copy-delete-bench.mjs addCopy": KNOWS("writes origins"),
  "scripts/table-copy-delete-bench.mjs run": KNOWS("counts origins", 2),
  "scripts/table-links-bench.mjs loadPoints": OWN("writes links"),
  "scripts/table-links-bench.mjs run": NONE("has it analyzed"),
};

const files = (dir, wanted) =>
  readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && wanted.test(entry.name))
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)))
    .filter((path) => !/^scripts\/(tests|integration)\//.test(path))
    .sort();
const textOf = (path) => readFileSync(join(ROOT, path), "utf8");
const named = (text) => text.match(/\btable_links\b/g)?.length ?? 0;

const FUNCTION =
  /^CREATE (?:OR REPLACE )?FUNCTION\s+(?:public\.)?(\w+)[\s\S]*?(\$\w*\$)[\s\S]*?\2[^;]*;/gim;
/** A function at the top of a module or right inside one that makes a service, or a constant. */
const NAMED_HERE =
  /^(?:(?: {2})?(?:export )?(?:async )?function\*?|(?:export )?const) (\w+)/;

/** The functions of the migrations as they are by now, and what the migrations say besides. */
function migrations() {
  const functions = new Map();
  const rest = new Map();
  for (const path of files("server/managed/migrations", /\.sql$/)) {
    const sql = textOf(path).replace(/--.*$/gm, "");
    for (const [text, name] of sql.matchAll(FUNCTION))
      functions.set(`sql ${name}`, text);
    rest.set(path, sql.replace(FUNCTION, ""));
  }
  return [...functions, ...rest];
}

/** The parts of a module by the name of the function or constant they are in, without comments. */
function partsOf(path) {
  const parts = new Map();
  let name = "";
  const code = textOf(path)
    .replace(/^\s*\/\*[\s\S]*?\*\//gm, "")
    .replace(/^\s*\/\/.*$/gm, "");
  for (const line of code.split("\n")) {
    name = NAMED_HERE.exec(line)?.[1] ?? name;
    parts.set(name, `${parts.get(name) ?? ""}${line}\n`);
  }
  return [...parts].map(([part, text]) => [`${path} ${part}`.trim(), text]);
}

/** Every place that names the table: `Map<place, its text>`. */
const places = () =>
  new Map(
    [
      ...migrations(),
      ...files("infra", /\.(sql|sh|mjs|bicep)$/).map((path) => [
        path,
        textOf(path).replace(/--.*$/gm, ""),
      ]),
      ...["server", "scripts", "src"].flatMap((dir) =>
        files(dir, /\.(mjs|js|ts|tsx)$/).flatMap(partsOf),
      ),
    ].filter(([, text]) => named(text)),
  );

test("everything that reads the links of tables is known, and why it takes no origin for a link", () => {
  const found = places();
  assert.deepEqual(
    Object.fromEntries(
      [...found].map(([at, text]) => [at, named(text)]).sort(),
    ),
    Object.fromEntries(
      Object.entries(READERS)
        .map(([at, { n }]) => [at, n])
        .sort(),
    ),
    "somebody new reads table_links, or reads it once more: say in READERS which entries it gets",
  );
  for (const [at, { why, knows }] of Object.entries(READERS))
    if (knows && !why)
      assert.match(
        found.get(at),
        /holdsOrigins\(|kind (NOT )?IN \('source', ?'numbers'\)|VALUE_COPIES/,
        `${at} no longer tells an origin from a link`,
      );
    else assert.ok(why, at);
});
