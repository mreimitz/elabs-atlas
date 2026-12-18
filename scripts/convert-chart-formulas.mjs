import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import {
  ConversionError,
  createChartConversionPort,
  formatConversionReport,
  runChartFormulaConversion,
} from "../server/managed/chart-formula-conversion.mjs";
import { terminalJson } from "./import-managed.mjs";

/**
 * DG-596 M4 (decision 48): the operator's command for the chart formula conversion
 * (server/managed/chart-formula-conversion.mjs). `--dry-run` is the proof: every chart's
 * values before and after, nothing written. `--apply` writes one revision per converted chart
 * as an Atlas administrator. One of the two is required: the command has no default mode.
 *
 * The database is only the one the operator names in ATLAS_ADMIN_DATABASE_URL (as
 * scripts/admin-managed.mjs reads it): no PG* defaults, no fallback, TLS verified unless
 * ATLAS_ADMIN_DATABASE_TLS=disable. Order of use: the dry run on a copy of production, the
 * owner reads its report, then the run in production (planning/Roadmap/DG-596-*, M4).
 */
export const CONVERT_USAGE = `Usage: node scripts/convert-chart-formulas.mjs (--dry-run | --apply --actor <uuid>) [--report <path>] [--json]

Moves every chart's head formulas from the chart language of DG-559 to the Atlas
formula language: one revision per changed chart ("Formulas moved to the Atlas
formula language"). Published revisions and pins are never changed. A chart
whose values would change, or that changed while the run read it, is left as
it is and listed; a later run tries it again and skips what is converted.

  --dry-run        the proof: works out every chart, writes nothing
  --apply          writes the revisions (needs --actor)
  --actor <uuid>   an active Atlas administrator; the audit rows carry them;
                   each revision keeps its author
  --report <path>  writes the full report as JSON to a new file
  --json           prints the report as JSON

Environment:
  ATLAS_ADMIN_DATABASE_URL   the managed database (required, never defaulted)
  ATLAS_ADMIN_DATABASE_TLS   verify (default) or disable
  ATLAS_ADMIN_DATABASE_CA    CA certificate file for a private CA

Exit codes: 0 done and nothing failed, 1 refused or a chart failed, 2 usage.`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parseConvertArgs(argv) {
  const out = {
    dryRun: false,
    apply: false,
    actorId: null,
    report: null,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--apply") out.apply = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--actor" || arg === "--report") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new ConversionError("usage", `${arg} needs a value.`);
      out[arg === "--actor" ? "actorId" : "report"] = value;
    } else throw new ConversionError("usage", "Unknown argument.");
  }
  if (out.help) return out;
  if (out.dryRun === out.apply)
    throw new ConversionError(
      "usage",
      "Give exactly one of --dry-run and --apply.",
    );
  if (out.apply && !(out.actorId && UUID.test(out.actorId)))
    throw new ConversionError("usage", "--apply needs --actor <uuid>.");
  if (out.dryRun && out.actorId)
    throw new ConversionError("usage", "--actor is for --apply only.");
  return out;
}

/** The database the operator named, and nothing else. */
export function loadConvertEnvironment(env) {
  const connectionString = env.ATLAS_ADMIN_DATABASE_URL;
  if (!connectionString)
    throw new ConversionError(
      "database-config-required",
      "Set ATLAS_ADMIN_DATABASE_URL to the managed database. The command never falls back to defaults.",
    );
  const tls = env.ATLAS_ADMIN_DATABASE_TLS ?? "verify";
  if (!["verify", "disable"].includes(tls))
    throw new ConversionError(
      "database-config-required",
      "ATLAS_ADMIN_DATABASE_TLS must be verify or disable.",
    );
  return Object.freeze({
    connectionString,
    tls,
    caPath: env.ATLAS_ADMIN_DATABASE_CA || null,
  });
}

/**
 * Runs the command. `deps` (tests): `createStore`, `writeReport`, `runId`.
 * Everything is checked (arguments, environment) before the database is reached.
 */
export async function runConvertCli({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
}) {
  const args = parseConvertArgs(argv);
  if (args.help) return { help: CONVERT_USAGE };
  const config = loadConvertEnvironment(env);
  const ssl =
    config.tls === "disable"
      ? false
      : config.caPath
        ? {
            rejectUnauthorized: true,
            ca: await readFile(resolve(cwd, config.caPath), "utf8"),
          }
        : { rejectUnauthorized: true };
  const store = (deps.createStore ?? createPostgresStore)({
    connectionString: config.connectionString,
    ssl,
  });
  try {
    if (!(await store.ready()))
      throw new ConversionError(
        "store-not-ready",
        "The managed database schema is not ready.",
      );
    const report = await runChartFormulaConversion({
      port: createChartConversionPort(store),
      apply: args.apply,
      actorId: args.actorId,
      runId: deps.runId ?? randomUUID(),
    });
    if (args.report)
      // A new file only: an earlier report is never overwritten.
      await (deps.writeReport ?? writeFile)(
        resolve(cwd, args.report),
        `${JSON.stringify(report, null, 2)}\n`,
        { flag: "wx", mode: 0o600 },
      );
    return { report, json: args.json };
  } finally {
    await store.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const json = process.argv.includes("--json");
  try {
    const out = await runConvertCli({
      argv: process.argv.slice(2),
      env: process.env,
    });
    if (out.help) console.log(out.help);
    else {
      console.log(
        json ? terminalJson(out.report) : formatConversionReport(out.report),
      );
      if (out.report.counts.failed) process.exitCode = 1;
    }
  } catch (error) {
    // Codes and fixed messages only: never echo connection strings or content.
    const code =
      typeof error?.code === "string" ? error.code : "conversion-failed";
    const message =
      error instanceof ConversionError
        ? error.message
        : `Conversion failed (${code}).`;
    if (json) console.error(JSON.stringify({ conversion: "failed", code }));
    else
      console.error(
        code === "usage" ? `${message}\n${CONVERT_USAGE}` : message,
      );
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
