import assert from "node:assert/strict";
import test from "node:test";
import {
  formatPurgeReport,
  parsePurgeArgs,
  PURGE_USAGE,
  runPurgeCli,
} from "../purge-managed.mjs";
import {
  parsePurgePeriod,
  PURGE_OFF_NOTICE,
  PURGE_PERIOD_ENV,
  readPurgeSchema,
} from "../../server/managed/trash-purge.mjs";

// DG-125: built and switched off (owner decision 2026-12-01). Without a
// retention period the CLI refuses before it opens a database connection.
const actor = "00000000-0000-4000-8000-000000000001";
const digest = `sha256:${"a".repeat(64)}`;
const never = () => assert.fail("no connection without a period");

test("the purge refuses before it connects while no period is set", async () => {
  for (const env of [{}, { [PURGE_PERIOD_ENV]: "" }])
    await assert.rejects(
      runPurgeCli({ argv: ["--actor", actor], env, connect: never }),
      (error) => error.code === "purge-period-unset",
    );
  await assert.rejects(
    runPurgeCli({
      argv: ["--actor", actor, "--apply", "--expect-plan", digest],
      env: {},
      connect: never,
    }),
    (error) => error.code === "purge-period-unset",
  );
});

test("a malformed period refuses before it connects", async () => {
  for (const value of ["0", "-1", "1.5", "30d", "36501", " 30"])
    await assert.rejects(
      runPurgeCli({
        argv: ["--actor", actor],
        env: { [PURGE_PERIOD_ENV]: value },
        connect: never,
      }),
      (error) => error.code === "purge-period-invalid",
      value,
    );
  assert.equal(parsePurgePeriod("30"), 30);
});

test("arguments: preview by default; apply only with a reviewed plan", () => {
  assert.deepEqual(parsePurgeArgs(["--actor", actor]), {
    actorId: actor,
    expectPlan: null,
    apply: false,
    json: false,
    help: false,
  });
  for (const argv of [
    [],
    ["--actor", "nope"],
    ["--actor", actor, "--apply"],
    ["--actor", actor, "--expect-plan", digest],
    ["--actor", actor, "--apply", "--expect-plan", "sha256:x"],
    ["--actor", actor, "--force"],
  ])
    assert.throws(
      () => parsePurgeArgs(argv),
      { code: "usage" },
      argv.join(" "),
    );
});

test("the help states the switched-off contract and the backups", async () => {
  const { help } = await runPurgeCli({
    argv: ["--help"],
    env: {},
    connect: never,
  });
  assert.equal(help, PURGE_USAGE);
  assert.ok(help.includes(PURGE_OFF_NOTICE));
  assert.match(help, /G-RETENTION/);
  assert.match(help, /stays in the backups until backup retention ends/);
});

test("the report prints codes and identifiers only, and the apply line", () => {
  const text = formatPurgeReport({
    purge: "preview",
    runId: "r",
    purgeAfterDays: 30,
    cutoff: "2024-01-01 00:00:00+00",
    planDigest: digest,
    counts: { due: 1, purge: 1, skip: 0 },
    entries: [
      {
        kind: "document",
        id: actor,
        deletedAt: "2023-12-01 00:00:00+00",
        result: "purge",
      },
    ],
  });
  assert.match(text, /Purge preview \(nothing removed\)/);
  assert.ok(text.includes(`--apply --expect-plan ${digest}`));
});

// DG-593: a table stays while a copy elsewhere shows its values. The operator
// reads which documents hold it, and what of each.
test("the report names the documents that hold a skipped table", () => {
  const holder = "00000000-0000-4000-8000-00000000000a";
  const parent = "00000000-0000-4000-8000-00000000000b";
  const held = (heldBy) =>
    formatPurgeReport({
      purge: "preview",
      runId: "r",
      purgeAfterDays: 30,
      cutoff: "2024-01-01 00:00:00+00",
      planDigest: digest,
      counts: { due: 1, purge: 0, skip: 1 },
      entries: [
        {
          kind: "document",
          id: actor,
          deletedAt: "2023-12-01 00:00:00+00",
          result: "skip",
          reason: "copied:table_stores.source_store_id",
          heldBy,
          holders: [
            {
              documentId: holder,
              parentDocumentId: parent,
              inTrash: true,
              copies: [
                "published",
                "earlier-publication",
                "waiting-request",
                "sent-back-request",
                "other-request",
              ],
              tables: [actor],
            },
          ],
        },
      ],
    });
  const text = held(1);
  assert.ok(
    text.includes(
      `  skip document ${actor} deleted 2023-12-01 00:00:00+00 (copied:table_stores.source_store_id)
    Held by copies of its values in 1 document (runbook 11 says what releases it):
    - document ${holder} inside ${parent}, in the Trash: its current publication, an earlier publication, a request that waits for approval, a request that was sent back, a request that is missing or was decided otherwise; holds table ${actor}`,
    ),
    text,
  );
  assert.ok(!text.includes("more"));
  assert.match(held(3), /in 3 documents .*\n.*\n {4}- and 2 more/);
});

// DG-584: the row store's partitioned rows are removed by key, never by row,
// so nothing may refer to them. A key into them refuses the purge.
test("a key into a partitioned child of the purge refuses the run", async () => {
  const key = (name, child, parent, column) => ({
    name,
    child,
    parent,
    child_columns: [column],
    parent_columns: ["id"],
  });
  const schemaWith = (extra) =>
    readPurgeSchema({
      async query(text, values) {
        if (/pg_constraint c JOIN pg_class ch/.test(text))
          return {
            rows: [
              key(
                "table_stores_document_id_fkey",
                "table_stores",
                "documents",
                "document_id",
              ),
              key(
                "table_rows_store_id_fkey",
                "table_rows",
                "table_stores",
                "store_id",
              ),
              ...extra,
            ],
          };
        if (/information_schema\.columns/.test(text))
          // The columns without a key that the purge's own pattern finds.
          return {
            rows: [
              { child: "form_answers", column: "store_id" },
              { child: "form_answers", column: "respondent" },
              { child: "table_erasures", column: "store_id" },
              { child: "table_erasure_runs", column: "store_id" },
              { child: "published_forms", column: "publication_id" },
              { child: "published_forms", column: "table_id" },
            ].filter(({ column }) => new RegExp(values[0]).test(column)),
          };
        throw new Error(`unexpected query: ${text}`);
      },
    });
  const base = await schemaWith([]);
  assert.ok(base.purgeable.includes("table_rows"));
  assert.ok(
    !base.unclassified.some((name) =>
      /^((form_answers|table_erasures|table_erasure_runs)\.|published_forms\.(publication_id|table_id)$)/.test(
        name,
      ),
    ),
  );
  // DG-590: whose answer a row is goes with the row's store; the receipts of
  // erased rows stay.
  assert.deepEqual(
    base.follow
      .filter((edge) => edge.childColumns.includes("store_id"))
      .map((edge) => [edge.child, edge.parent, edge.use]),
    [["form_answers", "table_stores", "owner"]],
  );
  // A new table naming a row: not in the map, so the run is refused.
  const unknown = await schemaWith([
    key("form_answers_row_id_fkey", "form_answers", "table_rows", "row_id"),
  ]);
  assert.ok(
    unknown.unclassified.includes("form_answers.form_answers_row_id_fkey"),
  );
  // A key the map does name still refuses when it points into the rows: the
  // purge never holds them by row, so it could neither follow nor check it.
  const named = await schemaWith([
    key("table_links_store_id_fkey", "table_links", "table_rows", "store_id"),
  ]);
  assert.ok(
    named.unclassified.includes("table_links.table_links_store_id_fkey"),
  );
});
