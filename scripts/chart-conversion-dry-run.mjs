import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import {
  CONVERSION_KINDS,
  inventoryCharts,
  summarizeInventories,
} from "../server/managed/chart-conversion.mjs";

/**
 * DG-557 milestone 1: the dry run of the one-time chart conversion. It reads the head revision
 * of every Markdown document and story in a managed database (trashed ones too), with the chart
 * blocks of each document's Blocks folder, and prints what converting their old charts into
 * chart assets would change: totals by form, old type, new form and unknown key, and, per
 * document, each chart with its lines, its result and its placement.
 *
 * It writes nothing. Every read runs in the store's read transaction, which is rolled back, and
 * the transaction is first set read only in PostgreSQL itself, so any write in it fails. The
 * report goes to stdout, or with --out to a file under this repository's `.local/` (git-ignored).
 *
 *   ATLAS_CHART_DRY_RUN_DATABASE_URL=postgres://… [ATLAS_CHART_DRY_RUN_DATABASE_TLS=disable] \
 *     node scripts/chart-conversion-dry-run.mjs [--json] [--details] [--out .local/<file>]
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = 200;
const UTF8 = new TextDecoder("utf-8", { fatal: true });
const USAGE =
  "Usage: node scripts/chart-conversion-dry-run.mjs [--json] [--details] [--out .local/<file>]";

export class DryRunError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** The command line: `{ json, details, out }`. */
export function parseDryRunArgs(argv) {
  const out = { json: false, details: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") out.json = true;
    else if (arg === "--details") out.details = true;
    else if (arg === "--out") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new DryRunError("usage", `--out needs a file. ${USAGE}`);
      out.out = value;
    } else throw new DryRunError("usage", `Unknown argument ${arg}. ${USAGE}`);
  }
  return out;
}

/** The report file: inside `.local/` of this repository, never anywhere else. */
export function reportPath(value, root = ROOT) {
  const local = resolve(root, ".local");
  const path = resolve(root, value);
  const inside = relative(local, path);
  if (!inside || inside.startsWith("..") || inside.split(sep).includes(".."))
    throw new DryRunError(
      "usage",
      "--out names a file under .local/ of this repository; the dry run writes nowhere else.",
    );
  return path;
}

/** Explicit configuration only: no PG* defaults. */
export function loadDryRunEnvironment(env) {
  const connectionString = env.ATLAS_CHART_DRY_RUN_DATABASE_URL;
  if (!connectionString)
    throw new DryRunError(
      "database-config-required",
      "Set ATLAS_CHART_DRY_RUN_DATABASE_URL to the managed database. The dry run never falls back to defaults.",
    );
  const tls = env.ATLAS_CHART_DRY_RUN_DATABASE_TLS ?? "verify";
  if (!["verify", "disable"].includes(tls))
    throw new DryRunError(
      "database-config-required",
      "ATLAS_CHART_DRY_RUN_DATABASE_TLS must be verify or disable.",
    );
  return {
    connectionString,
    tls,
    caPath: env.ATLAS_CHART_DRY_RUN_DATABASE_CA || null,
  };
}

/** One page of documents, after `after` by id, with their head text and publication. */
const DOCUMENTS = `SELECT d.id,d.title,d.kind,d.folder_id,d.owner_id,d.deleted_at,d.head_revision_id,
  r.source_bytes,p.revision_id AS published_revision_id
FROM documents d
JOIN revisions r ON r.document_id=d.id AND r.id=d.head_revision_id
LEFT JOIN publications p ON p.document_id=d.id AND p.id=d.publication_id
WHERE d.kind = ANY($1::text[]) AND ($2::uuid IS NULL OR d.id > $2::uuid)
ORDER BY d.id
LIMIT $3`;

/**
 * The chart blocks of these documents: each block's head revision, and the block revision the
 * document's head revision pins. A deleted block counts only while the head still pins it.
 */
const BLOCKS = `SELECT b.document_id,b.id,b.title,b.deleted_at,h.number AS head_number,h.definition_yaml,
  pinned.number AS pinned_number
FROM document_blocks b
JOIN documents d ON d.id=b.document_id
JOIN document_block_revisions h ON h.document_id=b.document_id AND h.block_id=b.id AND h.id=b.head_revision_id
LEFT JOIN revision_block_pins rp ON rp.revision_id=d.head_revision_id AND rp.block_id=b.id
LEFT JOIN document_block_revisions pinned ON pinned.id=rp.block_revision_id
WHERE b.kind='chart' AND b.document_id = ANY($1::uuid[])
  AND (b.deleted_at IS NULL OR rp.block_id IS NOT NULL)
ORDER BY b.document_id,b.created_at,b.id`;

/** Open comment threads anchored to a chart, by document. */
const COMMENTS = `SELECT document_id,count(*)::int AS threads
FROM comment_threads
WHERE anchor->>'kind'='chart' AND status='open' AND document_id = ANY($1::uuid[])
GROUP BY document_id`;

/**
 * Reads every document and returns `{ documents, totals }`: per document its owner, folder and
 * state, and its inventory (chart-conversion.mjs `inventoryCharts`). Runs in one read
 * transaction of `store`, set read only in PostgreSQL before the first read.
 */
export async function collectChartInventory(store, { pageSize = PAGE } = {}) {
  const documents = await store.read(async (tx) => {
    await tx.query("SELECT set_config('transaction_read_only','on',true)");
    const found = [];
    let after = null;
    for (;;) {
      const page = (
        await tx.query(DOCUMENTS, [[...CONVERSION_KINDS], after, pageSize])
      ).rows;
      if (page.length === 0) break;
      after = page.at(-1).id;
      const ids = page.map((row) => row.id);
      const blocks = new Map();
      for (const row of (await tx.query(BLOCKS, [ids])).rows) {
        const list = blocks.get(row.document_id) ?? [];
        list.push(row);
        blocks.set(row.document_id, list);
      }
      const comments = new Map(
        (await tx.query(COMMENTS, [ids])).rows.map((row) => [
          row.document_id,
          row.threads,
        ]),
      );
      for (const row of page) {
        const entry = {
          id: row.id,
          title: row.title,
          kind: row.kind,
          folderId: row.folder_id,
          ownerId: row.owner_id,
          trashed: row.deleted_at !== null,
          headRevisionId: row.head_revision_id,
          publishedRevisionId: row.published_revision_id ?? null,
          publicationBehindHead:
            row.published_revision_id != null &&
            row.published_revision_id !== row.head_revision_id,
          openChartComments: comments.get(row.id) ?? 0,
          blocks: (blocks.get(row.id) ?? []).map((block) => ({
            id: block.id,
            title: block.title,
            deleted: block.deleted_at !== null,
            headNumber: block.head_number,
            pinnedNumber: block.pinned_number ?? null,
          })),
        };
        let text;
        try {
          text = UTF8.decode(row.source_bytes);
        } catch {
          found.push({
            ...entry,
            inventory: {
              kind: row.kind,
              charts: [],
              rewritten: null,
              problems: [
                {
                  code: "not-utf8",
                  message: "The head revision is not UTF-8 text.",
                },
              ],
            },
          });
          continue;
        }
        const inventory = inventoryCharts({
          kind: row.kind,
          text,
          documentTitle: row.title,
          blocks:
            row.kind === "doc"
              ? (blocks.get(row.id) ?? []).map((block) => ({
                  id: block.id,
                  title: block.title,
                  definition: block.definition_yaml,
                }))
              : [],
        });
        found.push({ ...entry, inventory });
      }
      if (page.length < pageSize) break;
    }
    return found;
  });
  const totals = summarizeInventories(documents.map((d) => d.inventory));
  totals.openChartComments = documents.reduce(
    (sum, d) => sum + (d.inventory.charts.length ? d.openChartComments : 0),
    0,
  );
  totals.trashedWithCharts = documents.filter(
    (d) => d.trashed && d.inventory.charts.length,
  ).length;
  totals.publishedBehindHeadWithCharts = documents.filter(
    (d) => d.publicationBehindHead && d.inventory.charts.length,
  ).length;
  return { documents, totals };
}

const counts = (map) =>
  Object.entries(map).length
    ? Object.entries(map)
        .map(([key, n]) => `  ${key}: ${n}`)
        .join("\n")
    : "  (none)";

/** The report as text: totals, then (with `details`) each document holding a chart. */
export function formatReport({ documents, totals }, { details = false } = {}) {
  const out = [
    "Chart conversion dry run (DG-557). Nothing was written.",
    "",
    `Documents read: ${totals.documents} (Markdown documents and stories, trashed ones included)`,
    `Documents with old charts: ${totals.documentsWithCharts}`,
    `Old charts: ${totals.charts} (${totals.convertible} would convert, ${totals.notConvertible} would not)`,
    `Trashed documents with charts: ${totals.trashedWithCharts}`,
    `Documents whose publication is older than the head, with charts: ${totals.publishedBehindHeadWithCharts}`,
    `Open comment threads on charts: ${totals.openChartComments}`,
    `Placement checks that failed: ${totals.placementProblems}`,
    "",
    "By form:",
    counts(totals.byForm),
    "By old type:",
    counts(totals.byType),
    "By new form:",
    counts(totals.byTargetForm),
    "Settings left out, because they changed only the look or nothing (charts naming them):",
    counts(totals.byUnknownKey),
    "Why a chart would not convert (a chart can have several reasons):",
    counts(totals.byReason),
  ];
  if (details)
    for (const d of documents) {
      if (!d.inventory.charts.length && !d.inventory.problems.length) continue;
      out.push(
        "",
        `Document ${d.id} "${d.title}" (${d.kind}${d.trashed ? ", trashed" : ""}), folder ${d.folderId}, owner ${d.ownerId}`,
      );
      for (const problem of d.inventory.problems)
        out.push(`  Problem: ${problem.message}`);
      for (const chart of d.inventory.charts) {
        const where =
          chart.startLine === null
            ? "not placed"
            : `lines ${chart.startLine}-${chart.endLine}`;
        const block = chart.block
          ? ` block ${chart.block.id} "${chart.block.title}"`
          : "";
        out.push(
          `  Chart ${chart.index}: ${chart.form}${block}, ${chart.type ?? "no type"}, ${where}: ${
            chart.asset ? `converts to ${chart.targetForm}` : "does not convert"
          }`,
        );
        for (const { reason, detail } of chart.refusals)
          out.push(`    Refused: ${reason}${detail ? ` (${detail})` : ""}`);
        if (chart.unknownKeys.length)
          out.push(`    Left out: ${chart.unknownKeys.join(", ")}`);
        for (const warning of chart.warnings) out.push(`    Note: ${warning}`);
        for (const placement of chart.placements)
          out.push(
            `    Lines ${placement.startLine}-${placement.endLine} become: ${placement.text}`,
          );
      }
    }
  return `${out.join("\n")}\n`;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseDryRunArgs(argv);
  const config = loadDryRunEnvironment(env);
  const path = args.out === null ? null : reportPath(args.out);
  const ssl =
    config.tls === "disable"
      ? false
      : config.caPath
        ? {
            rejectUnauthorized: true,
            ca: await readFile(resolve(config.caPath), "utf8"),
          }
        : { rejectUnauthorized: true };
  const store = createPostgresStore({
    connectionString: config.connectionString,
    ssl,
  });
  let report;
  try {
    report = await collectChartInventory(store);
  } finally {
    await store.close();
  }
  const text = args.json
    ? `${JSON.stringify(report, null, 2)}\n`
    : formatReport(report, { details: args.details });
  if (path === null) process.stdout.write(text);
  else {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text, { mode: 0o600 });
    process.stdout.write(`Report written to ${relative(ROOT, path)}.\n`);
  }
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof DryRunError ? error.message : (error?.stack ?? error)}\n`,
    );
    process.exitCode = error instanceof DryRunError ? 2 : 1;
  });
