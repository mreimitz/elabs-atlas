// DG-584: the nightly row dump of user tables (server/managed/table-rows-dump.mjs and
// scripts/backup-table-rows.mjs) against a fake snapshot, and the restore's argument and
// configuration checks. The dump and restore against a real PostgreSQL are in
// scripts/integration/managed-table-rows-dump.test.mjs. DG-615: a restore applies the
// erasure receipts again, and the receipts mode carries them across a restore to a moment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  DUMP_FILE,
  ROW_DUMP_PAGE,
  dumpFileName,
  readDumpLines,
  writeTableRowsDump,
} from "../../server/managed/table-rows-dump.mjs";
import {
  checkDumpDirectory,
  parseDumpArgs,
  pruneDumps,
  runTableRowsDump,
  verifyDumpFile,
} from "../backup-table-rows.mjs";
import {
  applyTableRowsDump,
  checkReceiptsFile,
  countWithoutAuthorAhead,
  parseErasureArgs,
  parseRestoreArgs,
  runErasureReceipts,
  runTableRowsRestore,
} from "../restore-table-rows.mjs";

const tenant = "33333333-3333-4333-8333-333333333333";
const id = (n) =>
  `${String(n).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** A fake snapshot over arrays, answering the dump's five keyset statements. */
function fakeTx({
  stores = [],
  rows = [],
  links = [],
  changes = [],
  answers = [],
} = {}) {
  const page = (all, after, limit) => all.slice(after, after + limit);
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      calls.push(sql);
      if (sql.includes("set_config")) return { rows: [] };
      const limit = values.at(-1);
      if (sql.includes("FROM table_stores WHERE"))
        return {
          rows: page(
            stores,
            values[1] === null
              ? 0
              : stores.findIndex((s) => s.id === values[1]) + 1,
            limit,
          ),
        };
      if (sql.includes("FROM table_rows r"))
        return {
          rows: page(
            rows,
            values[1] === null
              ? 0
              : rows.findIndex(
                  (r) => r.store_id === values[1] && r.id === values[2],
                ) + 1,
            limit,
          ),
        };
      if (sql.includes("FROM table_links l"))
        return {
          rows: page(
            links,
            values[1] === null
              ? 0
              : links.findIndex(
                  (l) => l.store_id === values[1] && l.row_id === values[2],
                ) + 1,
            limit,
          ),
        };
      if (sql.includes("FROM table_row_changes c"))
        return {
          rows: page(
            changes,
            values[1] === null
              ? 0
              : changes.findIndex(
                  (c) =>
                    c.store_id === values[1] && c.seq === String(values[2]),
                ) + 1,
            limit,
          ),
        };
      if (sql.includes("FROM form_answers a"))
        return {
          rows: page(
            answers,
            values[1] === null
              ? 0
              : answers.findIndex(
                  (a) => a.store_id === values[1] && a.row_id === values[2],
                ) + 1,
            limit,
          ),
        };
      throw new Error(`unexpected statement ${sql}`);
    },
  };
}
const aStore = (n, over = {}) => ({
  id: id(n),
  document_id: id(1000 + n),
  kind: "table",
  shown_in: null,
  source_store_id: null,
  proposal_id: null,
  shown_columns: null,
  source_document_id: null,
  source_view: null,
  history_from: "0",
  change_seq: "3",
  row_count: "2",
  bytes: "40",
  tail: "2.5",
  created_at: "2026-12-18 10:00:00.123456+00",
  ...over,
});
const aRow = (store, n) => ({
  store_id: id(store),
  id: id(5000 + n),
  position: String(n),
  cells: '{"Name": "Row ' + n + '"}',
  version: 1,
  created_by: id(9),
  created_at: "2026-12-18 10:00:00.000001+00",
  updated_by: id(9),
  updated_at: "2026-12-18 10:00:00.000002+00",
  via_form: null,
  private_answer: false,
});
const aChange = (store, seq) => ({
  store_id: id(store),
  seq: String(seq),
  row_id: id(5000 + seq),
  actor: id(9),
  via: "browser",
  before: null,
  after: '{"Name": "x"}',
  at: "2026-12-18 10:00:00.5+00",
});
/** Whose answer row `n` is; `over` marks it as deleted. */
const anAnswer = (store, n, over = {}) => ({
  store_id: id(store),
  row_id: id(5000 + n),
  form_id: id(70),
  respondent: id(9),
  once: true,
  at: "2026-12-18 10:00:00.000003+00",
  gone_at: null,
  ...over,
});

const dumpOf = async (tx) => {
  const lines = [];
  const written = await writeTableRowsDump(tx, {
    tenantId: tenant,
    takenAt: "2026-12-18T01:00:00Z",
    emit: async (text) => lines.push(text),
  });
  return { lines, written };
};
const read = async (lines) => {
  const taken = [];
  const result = await readDumpLines(
    (async function* () {
      for (const l of lines) yield l.replace(/\n$/, "");
    })(),
    (o) => taken.push(o),
  );
  return { result, taken };
};

test("the dump carries stores, rows, links, the change log and whose answer a row is, in pages, with exact text values", async () => {
  const n = ROW_DUMP_PAGE + 5;
  const tx = fakeTx({
    stores: [aStore(1), aStore(2)],
    rows: Array.from({ length: n }, (_, i) => aRow(1, i)),
    links: [
      {
        store_id: id(1),
        row_id: id(5000),
        column_key: "Deal",
        target_store_id: id(2),
        target_row_id: id(5001),
      },
    ],
    changes: [aChange(1, 1), aChange(1, 2), aChange(2, 1)],
    answers: Array.from({ length: n }, (_, i) =>
      anAnswer(
        1,
        i,
        i === n - 1
          ? { once: false, gone_at: "2026-12-18 11:00:00.000004+00" }
          : {},
      ),
    ),
  });
  const { lines, written } = await dumpOf(tx);
  assert.deepEqual(written.counts, {
    stores: 2,
    rows: n,
    links: 1,
    changes: 3,
    answers: n,
  });
  // Timestamps are written in ISO, whatever the server's default, before any read.
  assert.equal(tx.calls[0], "SELECT set_config('DateStyle', 'ISO, MDY', true)");
  // Two row statements: the keyset paged past one full page.
  assert.equal(tx.calls.filter((s) => s.includes("table_rows r")).length, 2);
  assert.equal(tx.calls.filter((s) => s.includes("form_answers a")).length, 2);
  const objects = lines.map((l) => JSON.parse(l));
  assert.deepEqual(
    [...new Set(objects.map((o) => o.t))],
    ["header", "store", "row", "link", "change", "answer", "end"],
  );
  assert.equal(objects[0].tenantId, tenant);
  assert.equal(objects[1].createdAt, "2026-12-18 10:00:00.123456+00");
  assert.equal(objects[1].tail, "2.5");
  assert.equal(objects[3].cells, '{"Name": "Row 0"}');
  // A deleted answer's entry is carried with its mark.
  assert.deepEqual(objects.at(-2), {
    t: "answer",
    storeId: id(1),
    rowId: id(5000 + n - 1),
    formId: id(70),
    respondent: id(9),
    once: false,
    at: "2026-12-18 10:00:00.000003+00",
    goneAt: "2026-12-18 11:00:00.000004+00",
  });
  assert.equal(objects.at(-3).goneAt, null);
  assert.equal(objects.at(-3).once, true);
  assert.equal(objects.at(-1).sha256, written.sha256);
  const { result, taken } = await read(lines);
  assert.deepEqual(result.counts, written.counts);
  assert.equal(taken.length, objects.length - 1);
});

test("an empty database still writes a valid dump", async () => {
  const { lines, written } = await dumpOf(fakeTx());
  assert.deepEqual(written.counts, {
    stores: 0,
    rows: 0,
    links: 0,
    changes: 0,
    answers: 0,
  });
  assert.equal(lines.length, 2);
  await read(lines);
});

test("a dump that was changed, cut or reordered is refused", async () => {
  const { lines } = await dumpOf(
    fakeTx({
      stores: [aStore(1)],
      rows: [aRow(1, 1)],
      changes: [aChange(1, 1)],
    }),
  );
  const refused = (mutated) =>
    assert.rejects(read(mutated), (e) => e.code === "table-rows-dump-invalid");
  await refused(lines.map((l) => l.replace("Row 1", "Row 2")));
  await refused(lines.slice(0, -1));
  await refused(lines.filter((_, i) => i !== 2));
  await refused([lines[0], lines[2], lines[1], ...lines.slice(3)]);
  await refused([lines[0], lines[0], ...lines.slice(1)]);
  await refused([...lines, lines[0]]);
  await refused(lines.slice(1));
  await refused(["not json\n", ...lines.slice(1)]);
  await refused(lines.map((l) => l.replace('"version":1,', '"version":2,')));
});

test("file names carry the day and only such files are pruned, after the keep days", async () => {
  assert.equal(
    dumpFileName("2026-12-18T23:59:00Z"),
    "table-rows-2026-12-18.dump",
  );
  assert.ok(DUMP_FILE.test("table-rows-2026-12-18.dump"));
  assert.ok(!DUMP_FILE.test("table-rows-2026-12-18.dump.partial"));
  const dir = await mkdtemp(join(tmpdir(), "rows-prune-"));
  try {
    for (const name of [
      "table-rows-2026-11-01.dump",
      "table-rows-2026-11-13.dump",
      "table-rows-2026-11-14.dump",
      "table-rows-2026-12-18.dump",
      "notes.txt",
      "table-rows-2026-01-01.dump.partial",
    ])
      await writeFile(join(dir, name), "x");
    const removed = await pruneDumps(dir, new Date("2026-12-18T01:00:00Z"), 35);
    // 35 days before the 18th is the 13th of November: that day is still kept.
    assert.deepEqual(removed, ["table-rows-2026-11-01.dump"]);
    assert.deepEqual((await readdir(dir)).sort(), [
      "notes.txt",
      "table-rows-2026-01-01.dump.partial",
      "table-rows-2026-11-13.dump",
      "table-rows-2026-11-14.dump",
      "table-rows-2026-12-18.dump",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("arguments and the directory are checked before any database work", async () => {
  assert.deepEqual(parseDumpArgs(["--out-dir", "x"]), {
    outDir: "x",
    keepDays: 35,
  });
  assert.equal(
    parseDumpArgs(["--out-dir", "x", "--keep-days", "7"]).keepDays,
    7,
  );
  for (const bad of [
    [],
    ["--out-dir"],
    ["--out-dir", "x", "--out-dir", "y"],
    ["--out-dir", "x", "--keep-days", "0"],
    ["--out-dir", "x", "--keep-days", "9999"],
    ["--out-dir", "x", "--extra"],
  ])
    assert.throws(
      () => parseDumpArgs(bad),
      (e) => e.code === "usage",
      bad.join(" "),
    );
  assert.deepEqual(parseRestoreArgs(["--file", "f", "--apply"]), {
    file: "f",
    copyWithoutSource: null,
    apply: true,
  });
  // DG-593: one copy whose table is gone is named by its ID, once.
  const alone = "--copy-without-source";
  assert.deepEqual(parseRestoreArgs(["--file", "f", alone, id(1)]), {
    file: "f",
    copyWithoutSource: id(1),
    apply: false,
  });
  for (const bad of [
    ["--apply"],
    ["--file", "f", alone],
    ["--file", "f", alone, "--apply"],
    ["--file", "f", alone, "all"],
    ["--file", "f", alone, id(1), alone, id(2)],
  ])
    assert.throws(
      () => parseRestoreArgs(bad),
      (e) => e.code === "usage",
      bad.join(" "),
    );
  const dir = await mkdtemp(join(tmpdir(), "rows-dir-"));
  try {
    await assert.rejects(
      checkDumpDirectory(join(dir, "missing"), "/"),
      (e) => e.code === "out-dir-missing",
    );
    const open = join(dir, "open");
    await mkdir(open);
    await chmod(open, 0o777);
    await assert.rejects(
      checkDumpDirectory(open, "/"),
      (e) => e.code === "out-dir-unsafe",
    );
    await writeFile(join(dir, "file"), "x");
    await assert.rejects(
      checkDumpDirectory(join(dir, "file"), "/"),
      (e) => e.code === "out-dir-unsafe",
    );
    const good = join(dir, "good");
    await mkdir(good, { mode: 0o700 });
    assert.ok(await checkDumpDirectory(good, "/"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const ENV = {
  ATLAS_BACKUP_DATABASE_URL: "postgresql://atlas_backup@127.0.0.1:5432/atlas",
  ATLAS_BACKUP_DATABASE_TLS: "disable",
  ATLAS_BACKUP_TENANT_ID: tenant,
};

test("the dump job writes one private verified file, replaces the day's file, and leaves nothing on failure", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rows-run-"));
  await chmod(dir, 0o700);
  try {
    const tx = fakeTx({
      stores: [aStore(1)],
      rows: [aRow(1, 1)],
      changes: [aChange(1, 1)],
      answers: [anAnswer(1, 1)],
    });
    let closed = 0;
    const deps = {
      createStore: () => ({
        snapshot: (fn) => fn(tx),
        close: async () => closed++,
      }),
    };
    const now = new Date("2026-12-18T01:00:00Z");
    const report = await runTableRowsDump({
      argv: ["--out-dir", dir],
      env: ENV,
      now,
      deps,
    });
    assert.equal(report.tableRowsDump, "written");
    assert.equal(report.file, "table-rows-2026-12-18.dump");
    assert.deepEqual(
      [
        report.stores,
        report.rows,
        report.links,
        report.changes,
        report.answers,
      ],
      [1, 1, 0, 1, 1],
    );
    assert.deepEqual(await readdir(dir), ["table-rows-2026-12-18.dump"]);
    const path = join(dir, report.file);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.equal(
      gunzipSync(await readFile(path))
        .toString()
        .split("\n").length,
      7,
    );
    assert.equal((await verifyDumpFile(path)).header.tenantId, tenant);
    assert.equal(closed, 1);
    // The same day again replaces the file.
    await runTableRowsDump({ argv: ["--out-dir", dir], env: ENV, now, deps });
    assert.deepEqual(await readdir(dir), ["table-rows-2026-12-18.dump"]);

    // A database that fails leaves the earlier file and no partial one.
    const failing = {
      createStore: () => ({
        snapshot: async () => {
          throw Object.assign(new Error("x"), { code: "store-unavailable" });
        },
        close: async () => closed++,
      }),
    };
    await assert.rejects(
      runTableRowsDump({
        argv: ["--out-dir", dir],
        env: ENV,
        now: new Date("2026-12-19T01:00:00Z"),
        deps: failing,
      }),
      (e) => e.code === "store-unavailable",
    );
    assert.deepEqual(await readdir(dir), ["table-rows-2026-12-18.dump"]);
    assert.equal(closed, 3);

    // A missing credential stops before the directory is touched.
    await assert.rejects(
      runTableRowsDump({ argv: ["--out-dir", dir], env: {}, now, deps }),
      (e) => e.code === "database-config-required",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the restore refuses a bad configuration, a damaged dump and another installation before it connects", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rows-restore-"));
  try {
    const { lines } = await dumpOf(fakeTx({ stores: [aStore(1)] }));
    const good = join(dir, "table-rows-2026-12-18.dump");
    await writeFile(good, gzipSync(lines.join("")));
    const bad = join(dir, "table-rows-2026-12-17.dump");
    await writeFile(bad, gzipSync(lines.join("").replace("3333", "4444")));
    const notGzip = join(dir, "table-rows-2026-12-16.dump");
    await writeFile(notGzip, "plain text");
    let connected = 0;
    const deps = {
      createClient: () => ({
        connect: async () => connected++,
        query: async () => ({ rowCount: 0, rows: [] }),
        end: async () => {},
      }),
    };
    const env = {
      ATLAS_RESTORE_DATABASE_URL: "postgresql://x@127.0.0.1/db",
      ATLAS_RESTORE_DATABASE_TLS: "disable",
      ATLAS_RESTORE_TENANT_ID: tenant,
    };
    const run = (file, e = env) =>
      runTableRowsRestore({ argv: ["--file", file], env: e, deps });
    await assert.rejects(
      run(good, {}),
      (e) => e.code === "restore-config-required",
    );
    await assert.rejects(run(bad), (e) => e.code === "table-rows-dump-invalid");
    await assert.rejects(
      run(notGzip),
      (e) => e.code === "table-rows-dump-invalid",
    );
    await assert.rejects(
      run(good, {
        ...env,
        ATLAS_RESTORE_TENANT_ID: "44444444-4444-4444-8444-444444444444",
      }),
      (e) => e.code === "table-rows-dump-tenant-mismatch",
    );
    assert.equal(connected, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const other = "44444444-4444-4444-8444-444444444444";
/**
 * A fake restore transaction over a database of `documents` (live tables of a tenant, as
 * "document|tenant") and `stores`. `fill` is the row count the conditional fill answers (0: the
 * store was used between the check and the write); `wrong` makes the counter check find a store;
 * `reErased` is what applying the erasure receipts again answers (DG-615); `wrongAnswer` and
 * `clash` make the database find a wrong entry, or leave one out, and `receipts` are the erased
 * rows it knows, as "store|row"; `withoutAuthor` is how many answers it finds without a known
 * author (DG-590). `left` is what the comparison of a copy with its table finds, by the copy's
 * id; `copyReceipts` and `held` are the receipts found for one copy and the rows it holds after
 * them, and `inPublic` are the documents and requests that lie in Public or wait for it (DG-593).
 * `ways` are the folders above a copy's document, as each look at them finds them (the last stays).
 */
function restoreTx({
  documents = [],
  stores = [],
  fill = 1,
  wrong = false,
  reErased = 0,
  wrongAnswer = false,
  clash = false,
  receipts = [],
  withoutAuthor = 0,
  left = {},
  cleared = {},
  copyReceipts = 0,
  held = 0,
  inPublic = [],
  ways = [[]],
} = {}) {
  let looks = 0;
  const calls = [];
  const isWrite = (sql) => /^\s*(INSERT|UPDATE|DELETE)\b/.test(sql);
  return {
    calls,
    writes: () => calls.filter((c) => isWrite(c.sql)),
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("set_config")) return { rowCount: 1, rows: [] };
      if (sql.includes("st.kind = 'table'")) {
        const rows = stores.filter(
          (s) =>
            s.kind === "table" &&
            s.tenant_id === values[0] &&
            (values[1].includes(s.id) || values[2].includes(s.document_id)),
        );
        return { rowCount: rows.length, rows };
      }
      if (sql.includes("cp.kind <> 'table'")) return { rowCount: 0, rows: [] };
      if (sql.startsWith("WITH gone AS"))
        return {
          rowCount: 1,
          rows: [{ leftOut: 0, undecided: 0, links: 0, ...left[values[0]] }],
        };
      if (sql.startsWith("WITH bad AS"))
        return {
          rowCount: 1,
          rows: [{ emptied: 0, links: 0, ...cleared[values[0]] }],
        };
      if (sql.includes("AS receipts"))
        return { rowCount: 1, rows: [{ receipts: copyReceipts, rows: held }] };
      if (sql.endsWith("FROM place WHERE slot IS NULL")) {
        const rows = (ways[looks++] ?? ways.at(-1)).map((one) => ({ id: one }));
        return { rowCount: rows.length, rows };
      }
      if (/ FOR SHARE( OF o)?$/.test(sql)) return { rowCount: 0, rows: [] };
      if (sql.startsWith("WITH RECURSIVE place AS")) {
        const found = values.some((one) => inPublic.includes(one));
        return { rowCount: found ? 1 : 0, rows: [] };
      }
      if (sql.includes("FROM public.documents d")) {
        const ok = documents.includes(`${values[0]}|${values[1]}`);
        return { rowCount: ok ? 1 : 0, rows: ok ? [{}] : [] };
      }
      if (sql.includes("FROM public.table_stores WHERE document_id")) {
        const found = stores.filter(
          (s) =>
            (values[0] !== null && s.document_id === values[0]) ||
            s.id === values[1] ||
            (values[4] !== null &&
              s.shown_in === values[2] &&
              s.proposal_id === values[3] &&
              s.source_document_id === values[4] &&
              s.source_view === values[5]),
        );
        // As the driver reads jsonb.
        return {
          rowCount: found.length,
          rows: found.map((s) => ({
            ...s,
            shown_columns:
              typeof s.shown_columns === "string"
                ? JSON.parse(s.shown_columns)
                : s.shown_columns,
          })),
        };
      }
      if (sql.includes("FROM public.table_rows WHERE store_id"))
        return { rowCount: 0, rows: [] };
      if (sql.startsWith("UPDATE public.table_stores"))
        return { rowCount: fill, rows: [] };
      if (sql.includes("FROM public.table_stores WHERE id = $1")) {
        // A target lookup without a tenant would find any tenant's store.
        const ok = stores.some(
          (s) =>
            s.id === values[0] &&
            (values.length < 2 || s.tenant_id === values[1]),
        );
        return { rowCount: ok ? 1 : 0, rows: [] };
      }
      if (sql.includes("s.id = ANY"))
        return { rowCount: wrong ? 1 : 0, rows: wrong ? [{ id: id(1) }] : [] };
      if (sql.startsWith("INSERT INTO public.table_"))
        return { rowCount: 1, rows: [] };
      if (sql.startsWith("SELECT 1 FROM jsonb_to_recordset"))
        return { rowCount: wrongAnswer ? 1 : 0, rows: [] };
      if (sql.includes("JOIN public.table_erasures e")) {
        const rows = JSON.parse(values[0]).filter(
          (a) =>
            values[1] === tenant &&
            receipts.includes(`${a.store_id}|${a.row_id}`),
        );
        return { rowCount: rows.length, rows };
      }
      if (sql.startsWith("INSERT INTO public.form_answers("))
        return {
          rowCount: JSON.parse(values[0]).length - (clash ? 1 : 0),
          rows: [],
        };
      if (sql.includes("public.reapply_table_erasures("))
        return { rowCount: 1, rows: [{ erased: reErased }] };
      if (sql.includes("AS without_author FROM public.table_rows r"))
        return { rowCount: 1, rows: [{ without_author: withoutAuthor }] };
      throw new Error(`unexpected statement ${sql}`);
    },
  };
}
const linesOf = (lines) =>
  (async function* () {
    for (const l of lines) yield l.replace(/\n$/, "");
  })();
const aDump = () =>
  dumpOf(
    fakeTx({
      stores: [aStore(1), aStore(2)],
      rows: [aRow(1, 1), aRow(1, 2)],
      links: [
        {
          store_id: id(1),
          row_id: id(5001),
          column_key: "Deal",
          target_store_id: id(3),
          target_row_id: id(5003),
        },
      ],
      changes: [aChange(1, 1), aChange(1, 2)],
    }),
  );
const ours = (n) => `${id(1000 + n)}|${tenant}`;
const emptyStore = (n, over = {}) => ({
  id: id(n),
  tenant_id: tenant,
  document_id: id(1000 + n),
  kind: "table",
  shown_in: null,
  source_document_id: null,
  source_view: null,
  row_count: "0",
  change_seq: "0",
  ...over,
});
const nothingRestored = {
  stores: 0,
  rows: 0,
  links: 0,
  changes: 0,
  answers: 0,
};

test("a restore sets ISO dates, writes a new store with its tail, and never inserts past a clash", async () => {
  const { lines } = await aDump();
  const tx = restoreTx({ documents: [ours(1), ours(2)] });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  assert.deepEqual(report, {
    restored: { stores: 2, rows: 2, links: 0, changes: 2, answers: 0 },
    skipped: [],
    documents: [
      { documentId: id(1001), storeId: id(1), rows: 2 },
      { documentId: id(1002), storeId: id(2), rows: 0 },
    ],
    copies: [],
    reErased: 0,
  });
  assert.equal(
    tx.calls[0].sql,
    "SELECT set_config('DateStyle', 'ISO, MDY', true)",
  );
  const store = tx.calls.find((c) =>
    c.sql.startsWith("INSERT INTO public.table_stores"),
  );
  assert.deepEqual(store.values.slice(0, 7), [
    id(1),
    tenant,
    id(1001),
    "3",
    "2",
    "40",
    "2.5",
  ]);
  // The document check asks for this tenant's document.
  assert.deepEqual(
    tx.calls.find((c) => c.sql.includes("FROM public.documents d")).values,
    [id(1001), tenant, id(1001)],
  );
  // DG-593: a change without the mark of Person columns comes back as not known.
  const { sql: changes } = tx.calls.find((c) =>
    c.sql.startsWith("INSERT INTO public.table_row_changes"),
  );
  for (const side of ["before", "after"])
    assert.ok(
      changes.includes(
        `CASE WHEN x.${side}::jsonb ? '@person' THEN x.${side}::jsonb ELSE x.${side}::jsonb || '{"@person": null}'::jsonb END`,
      ),
      side,
    );
  assert.ok(tx.calls.every((c) => !/ON CONFLICT/i.test(c.sql)));
  const lookups = tx.calls.filter((c) =>
    c.sql.includes("FROM public.table_stores WHERE document_id"),
  );
  assert.equal(lookups.length, 2);
  assert.ok(lookups.every((c) => /FOR UPDATE$/.test(c.sql)));
});

test("a restore limited to some documents passes every other store over, unwritten and unnamed", async () => {
  const { lines } = await aDump();
  const tx = restoreTx({ documents: [ours(1), ours(2)] });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
    documentIds: new Set([id(1002)]),
  });
  assert.deepEqual(report, {
    restored: { stores: 1, rows: 0, links: 0, changes: 0, answers: 0 },
    skipped: [],
    documents: [{ documentId: id(1002), storeId: id(2), rows: 0 }],
    copies: [],
    reErased: 0,
  });
  // Store 1 was never looked at, so nothing of it is locked or written.
  assert.ok(
    tx.calls.every(
      (c) => !c.values.includes(id(1)) && !c.values.includes(id(1001)),
    ),
  );
  // A skipped store says which document it was and why.
  const none = await applyTableRowsDump(restoreTx(), {
    lines: linesOf(lines),
    tenantId: tenant,
    documentIds: new Set([id(1001)]),
  });
  assert.deepEqual(none.documents, [
    {
      documentId: id(1001),
      storeId: id(1),
      rows: 0,
      reason: "document-missing",
    },
  ]);
  assert.deepEqual(none.restored, nothingRestored);
});

test("a store of another document or tenant, a document's other store and another tenant's document are never written", async () => {
  const { lines } = await aDump();
  const cases = [
    // Store 1's id is held by another document of this tenant.
    [emptyStore(1, { document_id: id(1999) })],
    // Store 1's id and document, but another tenant's store.
    [emptyStore(1, { tenant_id: other })],
    // Document 1 has a store of another id.
    [emptyStore(77, { document_id: id(1001) })],
  ];
  for (const stores of cases) {
    const tx = restoreTx({ documents: [ours(1)], stores });
    const report = await applyTableRowsDump(tx, {
      lines: linesOf(lines),
      tenantId: tenant,
    });
    assert.deepEqual(report.skipped, [
      { storeId: id(1), reason: "store-differs" },
      { storeId: id(2), reason: "document-missing" },
    ]);
    assert.deepEqual(report.restored, nothingRestored);
    assert.deepEqual(tx.writes(), []);
  }
  // Document 2 belongs to another tenant: the check never sees it as ours.
  const tx = restoreTx({ documents: [`${id(1002)}|${other}`] });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  assert.equal(report.skipped[1].reason, "document-missing");
  assert.deepEqual(tx.writes(), []);
});

test("a store used between the restore's check and its write is skipped, and its rows are not written", async () => {
  const { lines } = await aDump();
  const tx = restoreTx({
    documents: [ours(1)],
    stores: [emptyStore(1)],
    fill: 0,
  });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  assert.deepEqual(report.skipped, [
    { storeId: id(1), reason: "store-in-use" },
    { storeId: id(2), reason: "document-missing" },
  ]);
  assert.deepEqual(report.restored, nothingRestored);
  const writes = tx.writes().map((c) => c.sql);
  assert.equal(writes.length, 1);
  assert.match(
    writes[0],
    /WHERE id=\$1::uuid AND tenant_id=\$2::uuid AND document_id IS NOT DISTINCT FROM \$3::uuid AND change_seq=0 AND row_count=0$/,
  );
});

// DG-588: the copies a publication shows are stores of no table document.
const copies = () => [
  aStore(1, {
    kind: "copy",
    document_id: null,
    shown_in: id(1001),
    source_store_id: id(8),
    proposal_id: id(7),
  }),
  aStore(2, {
    kind: "numbers",
    document_id: null,
    shown_in: id(1002),
    source_store_id: id(8),
    proposal_id: id(7),
    shown_columns: '{"columns": []}',
  }),
  // Read from an older copy: it keeps that one's day.
  aStore(3, {
    kind: "copy",
    document_id: null,
    shown_in: id(1003),
    source_store_id: id(8),
    proposal_id: id(7),
    shown_columns: '{"asOf": "2026-11-30T10:00:00.000Z"}',
  }),
];

test("a publication's copies go into the dump and come back for the document they are shown in", async () => {
  const { lines } = await dumpOf(
    fakeTx({ stores: copies(), rows: [aRow(1, 1), aRow(1, 2)] }),
  );
  const tx = restoreTx({
    documents: [ours(1), ours(2), ours(3)],
    stores: [emptyStore(8)],
  });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  assert.deepEqual(report.documents, [
    { documentId: id(1001), storeId: id(1), rows: 2 },
    { documentId: id(1002), storeId: id(2), rows: 0 },
    { documentId: id(1003), storeId: id(3), rows: 0 },
  ]);
  const written = tx.calls
    .filter((c) => c.sql.startsWith("INSERT INTO public.table_stores"))
    .map((c) => [c.values[2], ...c.values.slice(8)]);
  assert.deepEqual(written, [
    [null, "copy", id(1001), id(8), id(7), null, "0", null, null],
    [
      null,
      "numbers",
      id(1002),
      id(8),
      id(7),
      '{"columns": []}',
      "0",
      null,
      null,
    ],
    [
      null,
      "copy",
      id(1003),
      id(8),
      id(7),
      '{"asOf": "2026-11-30T10:00:00.000Z"}',
      "0",
      null,
      null,
    ],
  ]);
  // A copy that names no document, or claims to be a table's own rows, is a damaged dump.
  for (const over of [
    { shown_in: null },
    { document_id: id(1999) },
    { kind: "table" },
    { kind: "other" },
    // Beside its day, a copy of a whole table holds nothing there.
    ...[
      "{}",
      "null",
      "[]",
      '"2026-11-30"',
      '{"title": "x"}',
      '{"asOf": "2026-11-30", "title": "x"}',
      '{"asOf": 5}',
      '{"asOf": null}',
      ...notDays.map((day) => JSON.stringify({ asOf: day })),
      "no json",
    ].map((text) => ({ shown_columns: text })),
    // The other two kinds say more there, and their day is as strict.
    ...["source", "numbers"].flatMap((kind) =>
      [
        null,
        "null",
        "[]",
        "no json",
        '{"columns": [], "asOf": null}',
        ...notDays.map((day) => JSON.stringify({ columns: [], asOf: day })),
      ].map((text) => ({ kind, shown_columns: text })),
    ),
  ]) {
    const { lines: bad } = await dumpOf(
      fakeTx({
        stores: [
          {
            ...copies()[0],
            ...over,
            ...(["source", "numbers"].includes(over.kind)
              ? { document_id: null }
              : {}),
          },
        ],
      }),
    );
    await assert.rejects(
      applyTableRowsDump(restoreTx({ documents: [ours(1)] }), {
        lines: linesOf(bad),
        tenantId: tenant,
      }),
      (e) => e.code === "table-rows-dump-invalid",
    );
  }
});

test("a version 1 dump, from before copies existed, is still restored", async () => {
  const { lines } = await aDump();
  const old = lines.slice(0, -1).map((line) => {
    const o = JSON.parse(line);
    if (o.t === "header") o.version = 1;
    if (o.t === "store")
      for (const key of [
        "kind",
        "shownIn",
        "sourceStoreId",
        "proposalId",
        "shownColumns",
        "sourceDocumentId",
        "sourceView",
        "historyFrom",
      ])
        delete o[key];
    return `${JSON.stringify(o)}\n`;
  });
  const end = JSON.parse(lines.at(-1));
  delete end.counts.answers;
  end.sha256 = `sha256:${createHash("sha256").update(old.join("")).digest("hex")}`;
  const tx = restoreTx({ documents: [ours(1), ours(2)] });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf([...old, JSON.stringify(end)]),
    tenantId: tenant,
  });
  assert.equal(report.restored.stores, 2);
  assert.deepEqual(
    tx.calls
      .find((c) => c.sql.startsWith("INSERT INTO public.table_stores"))
      .values.slice(8),
    ["table", null, null, null, null, "0", null, null],
  );
});

/** No day as the server writes one: days are compared as text. */
const notDays = [
  "no date",
  "",
  "2026-11-30",
  "2026-11-30T10:00:00Z",
  "2026-11-30T10:00:00.000+00:00",
  "2026-13-45T10:00:00.000Z",
];

// DG-593: the fixed copies a published document shows, one a view of a table in each publication.
const fixedCopy = (n, source, over = {}) =>
  aStore(n, {
    kind: "source",
    document_id: null,
    shown_in: id(1001),
    source_store_id: id(8),
    proposal_id: id(7),
    shown_columns: '{"columns": []}',
    source_document_id: id(source),
    ...over,
  });
const restored = async (lines, stores = []) => {
  // The table the copies were taken from is there.
  const tx = restoreTx({
    documents: [ours(1)],
    stores: [emptyStore(8), ...stores],
  });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  return {
    tx,
    report,
    sources: tx.calls
      .filter((c) => c.sql.startsWith("INSERT INTO public.table_stores"))
      .map((c) => c.values.slice(-2)),
  };
};

test("a document's fixed copies come back, each for its own view of a table", async () => {
  const { lines } = await dumpOf(
    fakeTx({
      stores: [
        fixedCopy(1, 2001),
        fixedCopy(2, 2002),
        fixedCopy(3, 2001, { source_view: "open" }),
      ],
    }),
  );
  assert.equal(JSON.parse(lines[0]).version, 4);
  const { report, sources } = await restored(lines);
  assert.equal(report.restored.stores, 3);
  assert.deepEqual(sources, [
    [id(2001), null],
    [id(2002), null],
    [id(2001), "open"],
  ]);
  // The publication already has a copy of the first table without a view, under another id: it is kept.
  const taken = {
    ...fixedCopy(77, 2001),
    tenant_id: tenant,
    row_count: "0",
    change_seq: "0",
  };
  const beside = await restored(lines, [taken]);
  assert.deepEqual(beside.report.skipped, [
    { storeId: id(1), reason: "store-differs" },
  ]);
  assert.deepEqual(beside.sources, [
    [id(2002), null],
    [id(2001), "open"],
  ]);
  // The same store, but the copy of another table or of another view, or one that shows something
  // else or another day: nothing would write that again, and its rows would stand under it.
  for (const other of [
    { source_document_id: id(2003) },
    { source_view: "closed" },
    { shown_columns: '{"columns": [], "asOf": "2026-11-30T10:00:00.000Z"}' },
    { shown_columns: '{"columns": [{"key": "a"}]}' },
  ]) {
    const differs = await restored(lines, [{ ...taken, id: id(1), ...other }]);
    assert.deepEqual(differs.report.skipped, [
      { storeId: id(1), reason: "store-differs" },
    ]);
  }
  // The very same one, still empty, is filled, its keys in whatever order the database keeps them.
  const dated = '{"columns": [], "asOf": "2026-11-30T10:00:00.000Z"}';
  const { lines: again } = await dumpOf(
    fakeTx({ stores: [fixedCopy(1, 2001, { shown_columns: dated })] }),
  );
  const same = await restored(again, [
    {
      ...taken,
      id: id(1),
      shown_columns: '{"asOf": "2026-11-30T10:00:00.000Z", "columns": []}',
    },
  ]);
  assert.deepEqual(same.report.skipped, []);
  assert.equal(same.report.restored.stores, 1);
  // Only such a copy names a table, by a document's id, and a view of it.
  for (const store of [
    { ...copies()[0], source_document_id: id(2001) },
    { ...copies()[1], source_document_id: id(2001) },
    aStore(1, { source_document_id: id(2001) }),
    aStore(1, { source_view: "open" }),
    { ...copies()[1], source_view: "open" },
    fixedCopy(1, 2001, { source_view: "" }),
    fixedCopy(1, 2001, { source_view: "v".repeat(65) }),
  ]) {
    const { lines: bad } = await dumpOf(fakeTx({ stores: [store] }));
    await assert.rejects(
      restored(bad),
      (e) => e.code === "table-rows-dump-invalid",
    );
  }
});

test("a version 2 dump, from before fixed copies named their table, is still restored", async () => {
  const { lines } = await dumpOf(fakeTx({ stores: [copies()[0]] }));
  const old = lines.slice(0, -1).map((line) => {
    const o = JSON.parse(line);
    if (o.t === "header") o.version = 2;
    delete o.sourceDocumentId;
    delete o.sourceView;
    return `${JSON.stringify(o)}\n`;
  });
  const end = JSON.parse(lines.at(-1));
  delete end.counts.answers;
  end.sha256 = `sha256:${createHash("sha256").update(old.join("")).digest("hex")}`;
  const { report, sources } = await restored([...old, JSON.stringify(end)]);
  assert.equal(report.restored.stores, 1);
  assert.deepEqual(sources, [[null, null]]);
});

// DG-593: a copy never shows a row its table lost since the dump.
const calledAt = (tx, text) => tx.calls.findIndex((c) => c.sql.includes(text));

test("tables are locked and restored before the copies, and each copy is compared with its table last (DG-593)", async () => {
  // The copy (store 1) comes before the table it was taken from (store 8).
  const { lines } = await dumpOf(
    fakeTx({
      stores: [copies()[0], aStore(8)],
      rows: [aRow(1, 1), aRow(1, 2), aRow(8, 1)],
    }),
  );
  const tx = restoreTx({
    documents: [ours(1), ours(8)],
    left: { [id(1)]: { leftOut: 1 } },
  });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  const inserted = (n) =>
    tx.calls.findIndex(
      (c) =>
        c.sql.startsWith("INSERT INTO public.table_stores") &&
        c.values[0] === id(n),
    );
  const steps = [
    calledAt(tx, "st.kind = 'table'"),
    inserted(8),
    calledAt(tx, "cp.kind <> 'table'"),
    inserted(1),
    calledAt(tx, "INSERT INTO public.table_rows"),
    calledAt(tx, "s.id = ANY"),
    calledAt(tx, "public.reapply_table_erasures("),
    calledAt(tx, "WITH gone AS"),
  ];
  assert.ok(!steps.includes(-1), steps.join());
  assert.deepEqual(
    steps,
    [...steps].sort((a, b) => a - b),
  );
  assert.equal(steps.at(-1), tx.calls.length - 1);
  // Both locks go by id; the copy is compared with its own table only.
  assert.match(tx.calls[steps[0]].sql, /ORDER BY st\.id FOR NO KEY UPDATE/);
  assert.match(tx.calls[steps[2]].sql, /ORDER BY cp\.id FOR NO KEY UPDATE/);
  assert.deepEqual(tx.calls.at(-1).values, [id(1), id(8)]);
  assert.deepEqual(report.copies, [
    { storeId: id(1), leftOut: 1, undecided: 0 },
  ]);
});

test("the rows left out of a copy are counted apart, the undecided ones by themselves (DG-593)", async () => {
  const { lines } = await dumpOf(
    fakeTx({
      stores: [copies()[0]],
      rows: [aRow(1, 1), aRow(1, 2), aRow(1, 3)],
      links: [
        {
          store_id: id(1),
          row_id: id(5001),
          column_key: "Deal",
          target_store_id: id(8),
          target_row_id: id(5003),
        },
      ],
    }),
  );
  const tx = restoreTx({
    documents: [ours(1)],
    stores: [emptyStore(8)],
    left: { [id(1)]: { leftOut: 1, undecided: 1, links: 1 } },
  });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  assert.deepEqual(report, {
    restored: { stores: 1, rows: 1, links: 0, changes: 0, answers: 0 },
    skipped: [],
    documents: [{ documentId: id(1001), storeId: id(1), rows: 1 }],
    copies: [{ storeId: id(1), leftOut: 1, undecided: 1 }],
    reErased: 0,
  });
});

// Reverts: without `lost` the cell made from the table that is gone keeps its value and the list is
// empty; without `storesRead` the other tables are not held. What the statement empties is proven
// on PostgreSQL (managed-table-fixed-copies.test.mjs).
test("a chart's copy comes back without the cells made from rows that are gone (DG-593)", async () => {
  const origin = (key, target) => ({
    store_id: id(1),
    row_id: id(5001),
    column_key: key,
    target_store_id: id(target),
    target_row_id: id(5003),
  });
  const { lines } = await dumpOf(
    fakeTx({
      stores: [
        fixedCopy(1, 2001, {
          shown_columns: JSON.stringify({
            columns: [],
            taken: { seqs: { [id(8)]: "1", [id(9)]: "1" }, behind: {} },
          }),
        }),
      ],
      rows: [aRow(1, 1)],
      links: [origin("Rate", 8), origin("Town", 9)],
    }),
  );
  const tx = restoreTx({
    documents: [ours(1)],
    stores: [emptyStore(8)],
    cleared: { [id(1)]: { emptied: 2, links: 1 } },
  });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  const held = tx.calls.find((c) => c.sql.includes("st.kind = 'table'"));
  assert.deepEqual(held.values[1], [id(8), id(8), id(9)]);
  assert.match(
    tx.calls.find((c) => c.sql.includes("cp.kind <> 'table'")).sql,
    /cp\.kind IN \('source', 'numbers'\)[\s\S]*ORDER BY cp\.id/,
  );
  // Last of all, when the counters were checked and the receipts applied.
  const { sql, values } = tx.calls.at(-1);
  assert.match(sql, /^WITH bad AS/);
  assert.deepEqual(
    [values[0], JSON.parse(values[1])],
    [id(1), [{ row_id: id(5001), column_key: "Town" }]],
  );
  assert.deepEqual(report.copies, [
    { storeId: id(1), leftOut: 0, undecided: 0, emptied: 2 },
  ]);
  assert.equal(report.restored.links, 0);
});

// Reverts: in scripts/restore-table-rows.mjs, without `originStores` in `storesRead` the table that
// is gone is not held; with `o.sourceDocumentId` for the kind where `lost` is set the cell made
// from it keeps its value.
test("what a published table shows of others comes back without the cells made from rows that are gone (DG-593)", async () => {
  for (const kind of ["source", "numbers"]) {
    const { lines } = await dumpOf(
      fakeTx({
        stores: [
          fixedCopy(1, 2001, {
            kind,
            source_document_id: null,
            shown_columns: JSON.stringify({
              columns: [],
              originStores: [id(8), id(9)],
            }),
          }),
        ],
        rows: [aRow(1, 1)],
        links: [8, 9].map((target) => ({
          store_id: id(1),
          row_id: id(5001),
          column_key: target === 8 ? "Rate" : "Town",
          target_store_id: id(target),
          target_row_id: id(5003),
        })),
      }),
    );
    const tx = restoreTx({
      documents: [ours(1)],
      stores: [emptyStore(8)],
      cleared: { [id(1)]: { emptied: 1, links: 1 } },
    });
    const report = await applyTableRowsDump(tx, {
      lines: linesOf(lines),
      tenantId: tenant,
    });
    const held = tx.calls.find((c) => c.sql.includes("st.kind = 'table'"));
    assert.ok(held.values[1].includes(id(9)), kind);
    const { sql, values } = tx.calls.at(-1);
    assert.match(sql, /^WITH bad AS/, kind);
    assert.deepEqual(
      [values[0], JSON.parse(values[1])],
      [id(1), [{ row_id: id(5001), column_key: "Town" }]],
      kind,
    );
    assert.equal(report.copies[0].emptied, 1, kind);
  }
});

test("a copy whose table is gone does not come back, nothing of it is written, and the rest does (DG-593)", async () => {
  const { lines } = await dumpOf(
    fakeTx({
      stores: [copies()[0], aStore(2)],
      rows: [aRow(1, 1), aRow(2, 2)],
    }),
  );
  for (const stores of [
    [],
    // Another installation's table of that id is not the copy's table.
    [emptyStore(8, { tenant_id: other })],
  ]) {
    const tx = restoreTx({ documents: [ours(1), ours(2)], stores });
    const report = await applyTableRowsDump(tx, {
      lines: linesOf(lines),
      tenantId: tenant,
    });
    assert.deepEqual(report.skipped, [
      { storeId: id(1), reason: "source-gone" },
    ]);
    assert.deepEqual(report.copies, []);
    assert.equal(report.restored.stores, 1);
    assert.equal(report.restored.rows, 1);
    assert.doesNotMatch(JSON.stringify(tx.writes()), new RegExp(id(1)));
  }
});

// Revert: with an empty list instead of `lost` nothing of it is emptied.
test("a chart's copy named without its table loses the cells made from rows that are gone too (DG-593)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rows-copy-"));
  try {
    const origin = (key, target) => ({
      store_id: id(1),
      row_id: id(5001),
      column_key: key,
      target_store_id: id(target),
      target_row_id: id(5003),
    });
    const { lines } = await dumpOf(
      fakeTx({
        stores: [
          fixedCopy(1, 2001, {
            shown_columns: JSON.stringify({
              columns: [],
              taken: { seqs: { [id(8)]: "1", [id(9)]: "1" }, behind: {} },
            }),
          }),
        ],
        rows: [aRow(1, 1)],
        links: [origin("Town", 9)],
      }),
    );
    const file = join(dir, "table-rows-2026-12-18.dump");
    await writeFile(file, gzipSync(lines.join("")));
    const tx = restoreTx({ documents: [ours(1)], held: 1 });
    await runTableRowsRestore({
      argv: ["--file", file, "--copy-without-source", id(1)],
      env: {
        ATLAS_RESTORE_DATABASE_URL: "postgresql://x@127.0.0.1/db",
        ATLAS_RESTORE_DATABASE_TLS: "disable",
        ATLAS_RESTORE_TENANT_ID: tenant,
      },
      deps: {
        createClient: () => ({
          connect: async () => {},
          query: async (sql, values) =>
            /^(BEGIN|COMMIT|ROLLBACK)/.test(sql)
              ? { rowCount: 0, rows: [] }
              : tx.query(sql, values),
          end: async () => {},
        }),
      },
    });
    const emptied = tx.calls.find((c) => c.sql.startsWith("WITH bad AS"));
    assert.equal(emptied?.values[0], id(1));
    assert.deepEqual(JSON.parse(emptied.values[1]), [
      { row_id: id(5001), column_key: "Town" },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("one copy whose table is gone comes back only when it is named, after a preview, with what may be in it said (DG-593)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "rows-copy-"));
  try {
    const { lines } = await dumpOf(
      fakeTx({
        stores: [copies()[0], aStore(2)],
        rows: [aRow(1, 1), aRow(1, 2), aRow(2, 2)],
      }),
    );
    const file = join(dir, "table-rows-2026-12-18.dump");
    await writeFile(file, gzipSync(lines.join("")));
    const run = async (args, state = {}) => {
      const tx = restoreTx({ documents: [ours(1), ours(2)], ...state });
      const sent = [];
      const report = await runTableRowsRestore({
        argv: ["--file", file, "--copy-without-source", ...args],
        env: {
          ATLAS_RESTORE_DATABASE_URL: "postgresql://x@127.0.0.1/db",
          ATLAS_RESTORE_DATABASE_TLS: "disable",
          ATLAS_RESTORE_TENANT_ID: tenant,
        },
        deps: {
          createClient: () => ({
            connect: async () => {},
            query: async (sql, values) => {
              sent.push(sql);
              return /^(BEGIN|COMMIT|ROLLBACK)/.test(sql)
                ? { rowCount: 0, rows: [] }
                : tx.query(sql, values);
            },
            end: async () => {},
          }),
        },
      }).catch((e) => e);
      return { report, tx, last: sent.at(-1) };
    };
    const mayInclude =
      "The table this copy was taken from is gone: rows deleted there since the dump may be included.";
    const preview = await run([id(1)], { copyReceipts: 0, held: 2 });
    assert.deepEqual(preview.report, {
      tableRowsRestore: "preview",
      copyWithoutSource: {
        storeId: id(1),
        receipts: 0,
        rows: 2,
        leftOut: 0,
        notes: [
          mayInclude,
          "No erasure receipt was found for this copy or its table. This can also mean that the receipts were not carried over yet: run erasures apply first.",
        ],
      },
    });
    assert.equal(preview.last, "ROLLBACK");
    // The receipts of the copy and of its table are counted, after they were applied.
    assert.deepEqual(preview.tx.calls.at(-1).values, [tenant, id(1), id(8)]);
    // Only the named copy is written.
    assert.doesNotMatch(JSON.stringify(preview.tx.writes()), new RegExp(id(2)));
    const applied = await run([id(1), "--apply"], { copyReceipts: 1, held: 1 });
    assert.deepEqual(applied.report, {
      tableRowsRestore: "applied",
      copyWithoutSource: {
        storeId: id(1),
        receipts: 1,
        rows: 1,
        leftOut: 1,
        notes: [mayInclude],
      },
    });
    assert.equal(applied.last, "COMMIT");
    // The table is there: the comparison is the way, not this option.
    const there = await run([id(1), "--apply"], { stores: [emptyStore(8)] });
    assert.equal(there.report.code, "table-copy-has-source");
    assert.deepEqual(there.tx.writes(), []);
    // In Public, or in a request for it, no row could be removed from it any more.
    // Reverts: without `requireOutsidePublic` both come back.
    for (const at of [copies()[0].shown_in, copies()[0].proposal_id]) {
      assert.ok(at);
      for (const apply of [[], ["--apply"]]) {
        const open = await run([id(1), ...apply], { inPublic: [at] });
        assert.equal(open.report.code, "table-copy-in-public");
        assert.match(open.report.message, /is in Public, or a request/);
        assert.match(open.report.message, /Nothing was written\.$/);
        assert.equal(open.last, "ROLLBACK");
        assert.deepEqual(open.tx.writes(), []);
      }
    }
    // Where the document lies is held before any store, and read again: it was moved from one
    // folder to another while this waited. Only then it is asked whether that is in Public.
    // Reverts: without `holdPlace` nothing is held; without its second look `id(42)` is not.
    const moved = await run([id(1), "--apply"], {
      ways: [[id(41)], [id(42)]],
    });
    assert.equal(moved.last, "COMMIT");
    const steps = moved.tx.calls.flatMap(({ sql, values }) =>
      /FROM public\.folders WHERE .* FOR SHARE$/.test(sql)
        ? [["folders", ...values[0]]]
        : /FROM public\.documents o.* FOR SHARE OF o$/s.test(sql)
          ? [["documents", ...values]]
          : sql.includes("slot = 'public-root'")
            ? ["asked"]
            : /FROM public\.table_stores .*FOR (NO KEY )?UPDATE/s.test(sql)
              ? ["stores"]
              : [],
    );
    const shown = [copies()[0].shown_in, copies()[0].proposal_id];
    assert.deepEqual(steps.slice(0, 6), [
      ["folders", id(41)],
      ["documents", ...shown],
      ["folders", id(42)],
      ["documents", ...shown],
      "stores",
      "asked",
    ]);
    // A table's own store, or an id the dump does not hold, is no copy.
    for (const n of [2, 3]) {
      const none = await run([id(n), "--apply"]);
      assert.equal(none.report.code, "table-copy-not-in-dump");
      assert.deepEqual(none.tx.writes(), []);
    }
    // The document it was shown in is gone: nothing comes back, with the reason.
    const missing = await run([id(1), "--apply"], { documents: [] });
    assert.deepEqual(missing.report.copyWithoutSource, {
      storeId: id(1),
      reason: "document-missing",
      receipts: 0,
      rows: 0,
      leftOut: 0,
      notes: ["The copy was not brought back (document-missing)."],
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// DG-590: whose answer of a form a row is.
/** `lines` as `edit` leaves them, with the digest an editor could write. */
const rewritten = (lines, edit) => {
  const objects = edit(lines.map((l) => JSON.parse(l)));
  const body = objects.slice(0, -1).map((o) => `${JSON.stringify(o)}\n`);
  const sha256 = `sha256:${createHash("sha256").update(body.join("")).digest("hex")}`;
  return [...body, `${JSON.stringify({ ...objects.at(-1), sha256 })}\n`];
};
const inserts = (tx, table) =>
  tx.calls.flatMap((c, at) =>
    c.sql.startsWith(`INSERT INTO public.${table}(`)
      ? [{ at, rows: JSON.parse(c.values[0]) }]
      : [],
  );

test("whose answer a row is comes back after the rows and before the erasure receipts, a deleted answer still marked (DG-590)", async () => {
  // More entries than one batch, so the first go in while the dump is read.
  const gone = "2026-12-18 11:00:00.000004+00";
  const { lines } = await dumpOf(
    fakeTx({
      stores: [aStore(1), aStore(2)],
      rows: [aRow(1, 1)],
      changes: [aChange(1, 1), aChange(1, 2)],
      answers: [
        anAnswer(1, 1),
        ...Array.from({ length: 500 }, (_, i) =>
          anAnswer(1, 2 + i, { once: false, gone_at: gone }),
        ),
        anAnswer(2, 1),
      ],
    }),
  );
  const tx = restoreTx({ documents: [ours(1)] });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  // Store 2 did not come back, so its entry does not either.
  assert.equal(report.restored.answers, 501);
  const written = inserts(tx, "form_answers");
  assert.deepEqual(
    written.map((w) => w.rows.length),
    [500, 1],
  );
  assert.deepEqual(written[0].rows.slice(0, 2), [
    anAnswer(1, 1),
    anAnswer(1, 2, { once: false, gone_at: gone }),
  ]);
  const rows = inserts(tx, "table_rows");
  assert.equal(rows.length, 1);
  assert.ok(rows[0].at < written[0].at);
  const check = tx.calls.findIndex((c) => c.sql.includes("s.id = ANY"));
  const receipts = tx.calls.findIndex((c) =>
    c.sql.includes("public.reapply_table_erasures("),
  );
  assert.ok(written[1].at < check && check < receipts);
  // The restore's role may add an entry, never change or remove one.
  assert.ok(
    tx.writes().every((c) => !/(UPDATE|DELETE FROM) public\.form_/.test(c.sql)),
  );
});

test("a wrong entry and a person's second answer end the restore, and neither is left for PostgreSQL to refuse (DG-590)", async () => {
  const { lines } = await dumpOf(
    fakeTx({
      stores: [aStore(1)],
      rows: [aRow(1, 1)],
      changes: [aChange(1, 1)],
      answers: [anAnswer(1, 1)],
    }),
  );
  const refused = async (over) => {
    const tx = restoreTx({ documents: [ours(1)], ...over });
    const error = await applyTableRowsDump(tx, {
      lines: linesOf(lines),
      tenantId: tenant,
    }).then(
      () => assert.fail("it was restored"),
      (e) => e,
    );
    return { tx, error };
  };
  const wrong = await refused({ wrongAnswer: true });
  assert.equal(wrong.error.code, "table-rows-dump-invalid");
  assert.deepEqual(inserts(wrong.tx, "form_answers"), []);

  const { tx, error } = await refused({ clash: true });
  assert.equal(error.code, "table-rows-answer-clash");
  assert.equal(
    error.message,
    "This form already has an answer from the same person in another table; nothing was restored.",
  );
  assert.equal(error.cause, undefined);
  assert.doesNotMatch(inspect(error, { depth: 9 }), new RegExp(id(9)));
  // PostgreSQL's own words for the clash hold the person's id, also in its log: the statement
  // passes over exactly that clash, by the index's columns and condition, and the count tells.
  const insert = tx.calls.find((c) =>
    c.sql.startsWith("INSERT INTO public.form_answers("),
  );
  assert.match(
    insert.sql,
    /ON CONFLICT \(form_id, respondent\) WHERE once AND gone_at IS NULL DO NOTHING$/,
  );
  // Nothing follows it: the transaction ends there.
  assert.equal(tx.calls.at(-1), insert);
});

test("an entry whose row was erased after the dump is left out and is no clash; any other clash still ends the restore (DG-590)", async () => {
  const { lines } = await dumpOf(
    fakeTx({
      stores: [aStore(1)],
      rows: [aRow(1, 1), aRow(1, 2)],
      changes: [aChange(1, 1), aChange(1, 2)],
      answers: [anAnswer(1, 1), anAnswer(1, 2, { form_id: id(71) })],
    }),
  );
  const receipts = [`${id(1)}|${id(5001)}`];
  const restore = (tx) =>
    applyTableRowsDump(tx, { lines: linesOf(lines), tenantId: tenant });
  const tx = restoreTx({ documents: [ours(1)], receipts, reErased: 1 });
  const report = await restore(tx);
  // PostgreSQL is not offered the erased answer, so it can find no clash in it.
  assert.deepEqual(
    inserts(tx, "form_answers").map((w) => w.rows),
    [[anAnswer(1, 2, { form_id: id(71) })]],
  );
  // Its row goes the way every erased row goes: in with the others, and out by its receipt.
  assert.deepEqual(
    inserts(tx, "table_rows").flatMap((w) => w.rows.map((r) => r.id)),
    [id(5001), id(5002)],
  );
  assert.match(tx.calls.at(-2).sql, /public\.reapply_table_erasures\(/);
  assert.equal(report.reErased, 1);
  assert.equal(report.restored.answers, 2);
  // Only the receipts of this workspace, for the same table and row, as the re-erase reads them.
  const asked = tx.calls.find((c) =>
    /AS x\(store_id uuid, row_id uuid\)\s+JOIN public\.table_erasures e/.test(
      c.sql,
    ),
  );
  assert.match(
    asked.sql,
    /ON e\.store_id = x\.store_id AND e\.row_id = x\.row_id\s+WHERE e\.tenant_id = \$2$/,
  );
  assert.equal(asked.values[1], tenant);

  const stopped = restoreTx({ documents: [ours(1)], receipts, clash: true });
  await assert.rejects(
    restore(stopped),
    (e) => e.code === "table-rows-answer-clash",
  );
  assert.match(stopped.calls.at(-1).sql, /^INSERT INTO public\.form_answers\(/);
});

test("a restore counts the answers that came back without a known author, after the re-erase, and says nothing at none (DG-590)", async () => {
  const form = id(70);
  const { lines } = await dumpOf(
    fakeTx({
      stores: [aStore(1), aStore(2)],
      rows: [
        { ...aRow(1, 1), created_by: form, via_form: form },
        { ...aRow(1, 2), created_by: form, via_form: form },
      ],
      changes: [aChange(1, 1), aChange(1, 2)],
    }),
  );
  const older = rewritten(lines, (objects) =>
    objects.map((o) => {
      if (o.t === "header") return { ...o, version: 3 };
      if (o.t !== "end") return o;
      const { answers: _, ...counts } = o.counts;
      return { ...o, counts };
    }),
  );
  for (const dump of [lines, older]) {
    const restore = async (over) => {
      const tx = restoreTx({ documents: [ours(1)], ...over });
      const report = await applyTableRowsDump(tx, {
        lines: linesOf(dump),
        tenantId: tenant,
      });
      return { tx, report };
    };
    const { tx, report } = await restore({ reErased: 1, withoutAuthor: 1 });
    // The rows of the dump less the erased one; a plain number, beside what the report always says.
    const { answersWithoutAuthor, ...rest } = report;
    assert.equal(answersWithoutAuthor, 1);
    assert.deepEqual(rest, (await restore({ reErased: 1 })).report);
    assert.doesNotMatch(
      JSON.stringify(report),
      new RegExp([form, id(5001), id(5002), id(9), "Row "].join("|")),
    );
    // Asked last, once the erased rows are gone, and only of the store that came back.
    const asked = tx.calls.at(-1);
    assert.match(tx.calls.at(-2).sql, /public\.reapply_table_erasures\(/);
    assert.match(
      asked.sql,
      /r\.created_by = r\.via_form AND NOT EXISTS \(SELECT 1 FROM public\.form_answers a WHERE a\.store_id = r\.store_id AND a\.row_id = r\.id\)$/,
    );
    assert.deepEqual(asked.values, [[id(1)]]);
  }
});

test("a preview asks about answers without a known author 5,000 at a time and adds the numbers up (DG-590)", async () => {
  const asked = [];
  const tx = {
    query: async (_sql, [batch, tenantId]) => {
      const list = JSON.parse(batch);
      asked.push([list.length, tenantId]);
      // The first of each batch was erased since.
      return { rowCount: 1, rows: [{ without_author: list.length - 1 }] };
    },
  };
  const answers = Array.from({ length: 12_001 }, (_, n) => ({
    store_id: id(1),
    row_id: id(100_000 + n),
    document_id: id(2),
  }));
  assert.equal(await countWithoutAuthorAhead(tx, answers, tenant), 11_998);
  assert.deepEqual(asked, [
    [5000, tenant],
    [5000, tenant],
    [2001, tenant],
  ]);
});

test("beside a published copy, only the table's own answers are counted and an erased answer's entry stays out; the copy is compared after that (DG-593)", async () => {
  const form = id(70);
  const { lines } = await dumpOf(
    fakeTx({
      // The copy (store 1) comes before the table it was taken from (store 8).
      stores: [copies()[0], aStore(8)],
      rows: [
        aRow(1, 1),
        aRow(1, 2),
        { ...aRow(8, 1), created_by: form, via_form: form },
        { ...aRow(8, 2), created_by: form, via_form: form },
      ],
      changes: [aChange(8, 1), aChange(8, 2)],
      answers: [anAnswer(8, 1)],
    }),
  );
  const tx = restoreTx({
    documents: [ours(1), ours(8)],
    receipts: [`${id(8)}|${id(5001)}`],
    reErased: 2,
    withoutAuthor: 1,
    left: { [id(1)]: { leftOut: 1 } },
  });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  // The one entry has a receipt: it is no clash, and nothing of it is offered.
  assert.deepEqual(
    inserts(tx, "form_answers").flatMap((w) => w.rows),
    [],
  );
  const counted = calledAt(tx, "AS without_author");
  assert.deepEqual(tx.calls[counted].values, [[id(8)]]);
  const erased = calledAt(tx, "public.reapply_table_erasures(");
  assert.ok(erased < counted && counted < calledAt(tx, "WITH gone AS"));
  assert.equal(report.answersWithoutAuthor, 1);
  assert.equal(report.reErased, 2);
  assert.deepEqual(report.copies, [
    { storeId: id(1), leftOut: 1, undecided: 0 },
  ]);
  // A dump of copies alone has no answers to ask about.
  const alone = await restored(
    (await dumpOf(fakeTx({ stores: [copies()[0]], rows: [aRow(1, 1)] }))).lines,
  );
  assert.equal(calledAt(alone.tx, "AS without_author"), -1);
});

test("a version 3 dump, from before answers were carried, is still restored; it can hold none, and a version 4 dump counts them", async () => {
  const { lines } = await dumpOf(
    fakeTx({
      stores: [aStore(1)],
      rows: [aRow(1, 1)],
      changes: [aChange(1, 1)],
      answers: [anAnswer(1, 1)],
    }),
  );
  const uncounted = (o) => {
    const { answers: _, ...counts } = o.counts;
    return { ...o, counts };
  };
  const older = (objects) =>
    objects.map((o) =>
      o.t === "header"
        ? { ...o, version: 3 }
        : o.t === "end"
          ? uncounted(o)
          : o,
    );
  const { report } = await restored(
    rewritten(lines, (all) => older(all.filter((o) => o.t !== "answer"))),
  );
  assert.deepEqual(report.restored, {
    stores: 1,
    rows: 1,
    links: 0,
    changes: 1,
    answers: 0,
  });
  for (const edit of [
    older,
    (all) => all.map((o) => (o.t === "end" ? uncounted(o) : o)),
    (all) => all.filter((o) => o.t !== "answer"),
  ])
    await assert.rejects(
      read(rewritten(lines, edit)),
      (e) => e.code === "table-rows-dump-invalid",
    );
});

test("a link targets only a store of this tenant", async () => {
  const { lines } = await aDump();
  for (const [tenantOfTarget, links] of [
    [other, 0],
    [tenant, 1],
  ]) {
    const tx = restoreTx({
      documents: [ours(1)],
      stores: [emptyStore(3, { tenant_id: tenantOfTarget })],
    });
    const report = await applyTableRowsDump(tx, {
      lines: linesOf(lines),
      tenantId: tenant,
    });
    assert.equal(report.restored.links, links);
    assert.equal(
      tx.calls.some((c) => c.sql.startsWith("INSERT INTO public.table_links")),
      links === 1,
    );
  }
});

test("a dump whose store line or counters do not hold up writes nothing it keeps", async () => {
  const { lines } = await aDump();
  await assert.rejects(
    applyTableRowsDump(restoreTx({ documents: [ours(1)], wrong: true }), {
      lines: linesOf(lines),
      tenantId: tenant,
    }),
    (e) => e.code === "table-rows-dump-invalid",
  );
  // A store line with a tail that is no number; the digest rewritten, as an editor could.
  const objects = lines.map((l) => JSON.parse(l));
  objects[1].tail = "1; DROP";
  const body = objects.slice(0, -1).map((o) => `${JSON.stringify(o)}\n`);
  const hash = createHash("sha256");
  for (const l of body) hash.update(l);
  const end = { ...objects.at(-1), sha256: `sha256:${hash.digest("hex")}` };
  const tx = restoreTx({ documents: [ours(1)] });
  await assert.rejects(
    applyTableRowsDump(tx, {
      lines: linesOf([...body, `${JSON.stringify(end)}\n`]),
      tenantId: tenant,
    }),
    (e) => e.code === "table-rows-dump-invalid",
  );
  assert.deepEqual(tx.writes(), []);
});

test("a dump that names one store twice writes nothing it keeps", async () => {
  const { lines } = await aDump();
  const objects = lines.map((l) => JSON.parse(l));
  const store = objects.findIndex((o) => o.t === "store");
  const twice = [
    ...objects.slice(0, store + 1),
    objects[store],
    ...objects.slice(store + 1, -1),
  ];
  const body = twice.map((o) => `${JSON.stringify(o)}\n`);
  const hash = createHash("sha256");
  for (const l of body) hash.update(l);
  // The end line counts the second store line too, as an editor could make it.
  const last = objects.at(-1);
  const end = {
    ...last,
    counts: { ...last.counts, stores: last.counts.stores + 1 },
    sha256: `sha256:${hash.digest("hex")}`,
  };
  await assert.rejects(
    applyTableRowsDump(restoreTx({ documents: [ours(1)] }), {
      lines: linesOf([...body, `${JSON.stringify(end)}\n`]),
      tenantId: tenant,
    }),
    (e) => e.code === "table-rows-dump-invalid",
  );
});

test("a restore applies the erasure receipts again, last, for its tenant, and only when a store came back (DG-615)", async () => {
  const { lines } = await aDump();
  const tx = restoreTx({ documents: [ours(1), ours(2)], reErased: 2 });
  const report = await applyTableRowsDump(tx, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  assert.equal(report.reErased, 2);
  const at = tx.calls.findIndex((c) =>
    c.sql.includes("public.reapply_table_erasures("),
  );
  // After every write and after the counter check, so the counters it lowers
  // are the ones the check proved.
  assert.ok(tx.writes().every((w) => tx.calls.indexOf(w) < at));
  // Only the count of answers without a known author follows, and it reads (DG-590).
  assert.equal(at, tx.calls.length - 2);
  assert.match(tx.calls.at(-1).sql, /^SELECT count\(\*\)/);
  assert.ok(tx.calls.slice(0, at).some((c) => c.sql.includes("s.id = ANY")));
  assert.deepEqual(tx.calls[at].values, [tenant]);
  // It reads no switch and names no person: the receipt is the authority.
  assert.doesNotMatch(tx.calls[at].sql, /ATLAS_TABLE_ERASURE|actor/);
  // Nothing came back: nothing to erase again, and no call.
  const none = restoreTx({ reErased: 5 });
  const skipped = await applyTableRowsDump(none, {
    lines: linesOf(lines),
    tenantId: tenant,
  });
  assert.equal(skipped.reErased, 0);
  assert.ok(none.calls.every((c) => !c.sql.includes("reapply_table_erasures")));
});

test("the receipts mode: arguments and the file are checked before any database work (DG-615)", () => {
  assert.deepEqual(
    parseErasureArgs([
      "erasures",
      "export",
      "--since",
      "2026-12-01T00:00:00Z",
      "--out",
      "r.json",
    ]),
    {
      mode: "export",
      since: "2026-12-01T00:00:00Z",
      out: "r.json",
      file: null,
      apply: false,
    },
  );
  assert.deepEqual(
    parseErasureArgs(["erasures", "apply", "--file", "r.json", "--apply"]),
    { mode: "apply", since: null, out: null, file: "r.json", apply: true },
  );
  for (const argv of [
    ["erasures"],
    ["erasures", "wipe"],
    ["erasures", "export", "--out", "r.json"],
    ["erasures", "export", "--since", "yesterday", "--out", "r.json"],
    ["erasures", "export", "--since", "2026-12-01T00:00:00Z"],
    ["erasures", "apply"],
    ["erasures", "apply", "--file", "a", "--file", "b"],
    ["erasures", "apply", "--file", "a", "--since", "2026-12-01T00:00:00Z"],
    [
      "erasures",
      "export",
      "--since",
      "2026-12-01T00:00:00Z",
      "--out",
      "r",
      "--apply",
    ],
  ])
    assert.throws(
      () => parseErasureArgs(argv),
      { code: "usage" },
      argv.join(" "),
    );
  const receipt = {
    store: id(1),
    row: id(5001),
    actor: id(9),
    at: "2026-12-02T10:00:00.5+00:00",
  };
  const file = (over = {}) =>
    JSON.stringify({
      kind: "atlas-table-erasures",
      version: 1,
      tenantId: tenant,
      receipts: [receipt],
      ...over,
    });
  assert.deepEqual(checkReceiptsFile(file(), tenant), [receipt]);
  for (const text of [
    "not json",
    file({ kind: "other" }),
    file({ version: 2 }),
    file({ receipts: {} }),
    file({ receipts: [{ ...receipt, row: "1; DROP" }] }),
    file({ receipts: [{ ...receipt, actor: null }] }),
    file({ receipts: [{ ...receipt, at: "soon" }] }),
  ])
    assert.throws(() => checkReceiptsFile(text, tenant), {
      code: "table-erasures-file-invalid",
    });
  assert.throws(() => checkReceiptsFile(file(), other), {
    code: "table-erasures-tenant-mismatch",
  });
});

test("the receipts mode writes a new private file, never overwrites, and applies in one transaction kept only with --apply (DG-615)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "erasure-receipts-"));
  try {
    const calls = [];
    const receipt = {
      store: id(1),
      row: id(5001),
      actor: id(9),
      at: "2026-12-02T10:00:00+00:00",
    };
    let connected = 0;
    const deps = {
      createClient: () => ({
        connect: async () => connected++,
        async query(sql, values = []) {
          calls.push({ sql, values });
          if (sql.includes("FROM public.table_erasures"))
            return { rows: [{ ...receipt }] };
          if (sql.includes("restore_table_erasures("))
            return { rows: [{ recorded: 1 }] };
          if (sql.includes("reapply_table_erasures("))
            return { rows: [{ erased: 1 }] };
          return { rows: [] };
        },
        end: async () => {},
      }),
    };
    const env = {
      ATLAS_RESTORE_DATABASE_URL: "postgresql://x@127.0.0.1/db",
      ATLAS_RESTORE_DATABASE_TLS: "disable",
      ATLAS_RESTORE_TENANT_ID: tenant,
    };
    const out = join(dir, "receipts.json");
    const exportArgs = [
      "erasures",
      "export",
      "--since",
      "2026-12-01T00:00:00Z",
      "--out",
      out,
    ];
    const exported = await runErasureReceipts({
      argv: exportArgs,
      env,
      deps,
      now: () => new Date("2026-12-03T00:00:00Z"),
    });
    assert.deepEqual(exported, { tableErasures: "exported", receipts: 1 });
    assert.equal((await stat(out)).mode & 0o777, 0o600);
    const read = calls.find((c) =>
      c.sql.includes("FROM public.table_erasures"),
    );
    assert.deepEqual(read.values, [tenant, "2026-12-01T00:00:00Z"]);
    // Export reads only: its transaction is rolled back.
    const ends = (list) =>
      list
        .map((c) => c.sql)
        .filter((q) => q === "BEGIN" || q === "COMMIT" || q === "ROLLBACK");
    assert.deepEqual(ends(calls), ["BEGIN", "ROLLBACK"]);
    await assert.rejects(runErasureReceipts({ argv: exportArgs, env, deps }), {
      code: "table-erasures-file-exists",
    });
    calls.length = 0;
    const preview = await runErasureReceipts({
      argv: ["erasures", "apply", "--file", out],
      env,
      deps,
    });
    assert.deepEqual(preview, {
      tableErasures: "preview",
      receipts: 1,
      recorded: 1,
      reErased: 1,
    });
    assert.deepEqual(
      calls.map((c) => c.sql.split(" ")[0]),
      ["BEGIN", "SELECT", "SELECT", "ROLLBACK"],
    );
    // Receipts first, then the erasure again, for this tenant.
    assert.match(calls[1].sql, /restore_table_erasures\(/);
    assert.deepEqual(calls[1].values, [tenant, JSON.stringify([receipt])]);
    assert.match(calls[2].sql, /reapply_table_erasures\(/);
    assert.deepEqual(calls[2].values, [tenant]);
    calls.length = 0;
    const applied = await runErasureReceipts({
      argv: ["erasures", "apply", "--file", out, "--apply"],
      env,
      deps,
    });
    assert.equal(applied.tableErasures, "applied");
    assert.equal(calls.at(-1).sql, "COMMIT");
    // Another installation's file never reaches the database.
    const before = connected;
    await assert.rejects(
      runErasureReceipts({
        argv: ["erasures", "apply", "--file", out],
        env: { ...env, ATLAS_RESTORE_TENANT_ID: other },
        deps,
      }),
      { code: "table-erasures-tenant-mismatch" },
    );
    assert.equal(connected, before);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
