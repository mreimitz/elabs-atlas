import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import {
  parsePurgePeriod,
  PURGE_OFF_NOTICE,
  PURGE_PERIOD_ENV,
  PurgeError,
  runTrashPurge,
} from "../server/managed/trash-purge.mjs";
import { terminalJson } from "./import-managed.mjs";

/**
 * DG-125 operator purge of old Trash entries. Built and switched off (owner
 * decision 2026-12-01): no retention period may be set until gate
 * G-RETENTION records one, and without ATLAS_TRASH_PURGE_AFTER_DAYS this
 * refuses before it connects. Preview is the default; removing needs --apply
 * together with the reviewed preview's --expect-plan digest. Runbook 11 in
 * docs/managed-runbooks.md; the rules in server/managed/trash-purge.mjs.
 */
export const PURGE_USAGE = `Usage: node scripts/purge-managed.mjs --actor <uuid> [--apply --expect-plan <sha256:digest>] [--json]

Permanently removes Trash entries (deleted documents, and deleted folders with
everything deleted with them) that were deleted at or before the database's
now() minus ${PURGE_PERIOD_ENV} days, with their revisions, publications,
comments and the images only they used. An entry something kept still uses or
names is skipped. So is a table while a copy elsewhere still shows its values:
the report then names the documents that hold it, and runbook 11 says what
releases it. Preview (the default) writes nothing.

${PURGE_OFF_NOTICE}

Purged data stays in the backups until backup retention ends: the database's
point-in-time backups and the nightly git backup's history keep it.

Environment:
  ${PURGE_PERIOD_ENV}   retention period in days (unset: refuses)
  ATLAS_MIGRATION_DATABASE_URL   migration credential (required)
  ATLAS_MIGRATION_DATABASE_CA    CA certificate file for a private CA

--actor must be an active Atlas administrator grant holder. Exit codes: 0 done,
1 refused or any entry failed, 2 usage.`;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^sha256:[a-f0-9]{64}$/;

export function parsePurgeArgs(argv) {
  const out = {
    actorId: null,
    expectPlan: null,
    apply: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") out.apply = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--actor" || arg === "--expect-plan") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new PurgeError("usage", `${arg} needs a value.\n${PURGE_USAGE}`);
      out[arg === "--actor" ? "actorId" : "expectPlan"] = value;
    } else throw new PurgeError("usage", `Unknown argument.\n${PURGE_USAGE}`);
  }
  if (out.help) return out;
  if (!out.actorId || !uuid.test(out.actorId))
    throw new PurgeError(
      "usage",
      `--actor <uuid> is required.\n${PURGE_USAGE}`,
    );
  if (out.expectPlan !== null && !SHA256.test(out.expectPlan))
    throw new PurgeError("usage", `--expect-plan must be a sha256: digest.`);
  if (out.apply && !out.expectPlan)
    throw new PurgeError(
      "usage",
      "--apply requires --expect-plan <digest> from a reviewed preview.",
    );
  if (!out.apply && out.expectPlan)
    throw new PurgeError("usage", "--expect-plan needs --apply.");
  return out;
}

async function connectMigration(env) {
  // Explicit migration credential, never startup or inherited PG* defaults.
  const connectionString = env.ATLAS_MIGRATION_DATABASE_URL;
  if (!connectionString)
    throw new PurgeError(
      "invalid-store-config",
      "ATLAS_MIGRATION_DATABASE_URL is required.",
    );
  const ssl = env.ATLAS_MIGRATION_DATABASE_CA
    ? {
        rejectUnauthorized: true,
        ca: await readFile(env.ATLAS_MIGRATION_DATABASE_CA, "utf8"),
      }
    : { rejectUnauthorized: true };
  const client = new pg.Client({
    connectionString,
    ssl,
    connectionTimeoutMillis: 5000,
    statement_timeout: 120000,
    application_name: "atlas-trash-purge",
  });
  await client.connect();
  return client;
}

/**
 * Runs the CLI: the period is read before anything else and refuses when
 * unset; `connect` (tests) replaces the migration connection.
 */
export async function runPurgeCli({ argv, env, connect = connectMigration }) {
  const args = parsePurgeArgs(argv);
  if (args.help) return { help: PURGE_USAGE };
  const purgeAfterDays = parsePurgePeriod(env[PURGE_PERIOD_ENV]);
  const client = await connect(env);
  try {
    return await runTrashPurge({
      client,
      actorId: args.actorId,
      purgeAfterDays,
      apply: args.apply,
      expectPlan: args.expectPlan,
    });
  } finally {
    await client.end().catch(() => {});
  }
}

/** What a holding document's copies belong to, in the operator's words. */
const COPIES = {
  published: "its current publication",
  "earlier-publication": "an earlier publication",
  "waiting-request": "a request that waits for approval",
  "sent-back-request": "a request that was sent back",
  "other-request": "a request that is missing or was decided otherwise",
};

/** Who holds a skipped table: identifiers only, no title and no value. */
function heldLines({ heldBy, holders }) {
  if (!heldBy) return [];
  const lines = [
    `    Held by copies of its values in ${heldBy} document${heldBy === 1 ? "" : "s"} (runbook 11 says what releases it):`,
  ];
  for (const one of holders)
    lines.push(
      `    - document ${one.documentId}${one.parentDocumentId ? ` inside ${one.parentDocumentId}` : ""}${one.inTrash ? ", in the Trash" : ""}: ${one.copies.map((key) => COPIES[key] ?? key).join(", ")}; holds table ${one.tables.join(", ")}`,
    );
  if (heldBy > holders.length)
    lines.push(`    - and ${heldBy - holders.length} more`);
  return lines;
}

export function formatPurgeReport(report) {
  const lines = [
    `${report.purge === "applied" ? "Purge applied" : "Purge preview (nothing removed)"}: run ${report.runId}`,
    `Period ${report.purgeAfterDays} days; cutoff ${report.cutoff} (database time).`,
    `Plan digest ${report.planDigest}`,
    `Counts: ${Object.entries(report.counts)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")}`,
  ];
  for (const entry of report.entries)
    lines.push(
      `  ${entry.result} ${entry.kind} ${entry.id} deleted ${entry.deletedAt}${entry.reason ? ` (${entry.reason})` : ""}${entry.code ? ` (${entry.code})` : ""}`,
      ...heldLines(entry),
    );
  if (report.purge === "preview" && report.counts.due)
    lines.push(
      `To remove exactly this plan: add --apply --expect-plan ${report.planDigest}`,
    );
  return lines.join("\n");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const json = process.argv.includes("--json");
  try {
    const report = await runPurgeCli({
      argv: process.argv.slice(2),
      env: process.env,
    });
    if (report.help) console.log(report.help);
    else {
      console.log(json ? terminalJson(report) : formatPurgeReport(report));
      if (report.counts.failed) process.exitCode = 1;
    }
  } catch (error) {
    // Codes and fixed messages only: never echo connection strings or content.
    const code = typeof error?.code === "string" ? error.code : "purge-failed";
    const message =
      error instanceof PurgeError ? error.message : `Purge failed (${code}).`;
    if (json) console.error(JSON.stringify({ purge: "failed", code }));
    else console.error(message);
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
