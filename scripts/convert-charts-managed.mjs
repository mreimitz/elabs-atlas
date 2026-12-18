import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createChartConversionServices } from "../server/managed/chart-conversion-services.mjs";
import { runChartConversion } from "../server/managed/chart-conversion-run.mjs";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import { StoreError } from "../server/managed/store-errors.mjs";

/**
 * DG-557 operator command: turns the older charts written into documents and
 * stories into charts of their own (server/managed/chart-conversion-run.mjs).
 * Preview is the default and cannot write; converting needs --apply. It runs
 * with the app's own database role, next to a running app, and can be stopped
 * and started again at any time.
 *
 * Output is for a job log: one JSON line per document, then the totals, with
 * ids, counts and codes only.
 */
export const CONVERT_USAGE = `Usage: node scripts/convert-charts-managed.mjs [--apply]

Reports which older charts would become charts of their own, and which would
stay as they are and why. Writes nothing without --apply.

Environment:
  ATLAS_CHART_CONVERSION_DATABASE_URL   the app's database credential (required)
  ATLAS_CHART_CONVERSION_DATABASE_CA    CA certificate file for a private CA
  ATLAS_CHART_CONVERSION_DATABASE_TLS   verify (default) or disable

Exit codes: 0 done, 1 refused or any document failed, 2 usage.`;

/**
 * Whether a content backup of this release can be restored with everything the
 * conversion records (DG-572). Until it can, --apply is refused: a line in a
 * log would be read after the documents had changed.
 */
const BACKUP_RESTORES_CONVERSIONS = false;

const MESSAGES = {
  "restore-not-ready":
    "Converting is switched off in this release: a content backup does not bring converted charts back completely yet. The preview works.",
  "database-config-required":
    "Set ATLAS_CHART_CONVERSION_DATABASE_URL to the managed database, and ATLAS_CHART_CONVERSION_DATABASE_TLS only to verify or disable. The command never falls back to defaults.",
  "store-not-ready": "The managed database schema is not ready.",
};

export class ConvertChartsError extends Error {
  constructor(code, message = MESSAGES[code]) {
    super(message);
    this.name = "ConvertChartsError";
    this.code = code;
  }
}

export function parseConvertArgs(argv) {
  const out = { apply: false, help: false };
  for (const arg of argv)
    if (arg === "--apply") out.apply = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else
      throw new ConvertChartsError(
        "usage",
        `Unknown argument.\n${CONVERT_USAGE}`,
      );
  return out;
}

async function storeOptions(env) {
  const connectionString = env.ATLAS_CHART_CONVERSION_DATABASE_URL,
    tls = env.ATLAS_CHART_CONVERSION_DATABASE_TLS || "verify",
    ca = env.ATLAS_CHART_CONVERSION_DATABASE_CA;
  if (!connectionString || !["verify", "disable"].includes(tls))
    throw new ConvertChartsError("database-config-required");
  if (tls === "disable") return { connectionString, ssl: false };
  return {
    connectionString,
    ssl: {
      rejectUnauthorized: true,
      ...(ca ? { ca: await readFile(ca, "utf8") } : {}),
    },
  };
}

/**
 * Runs the command and answers its exit code. `write` gets one object per
 * output line. `deps` is for tests; no argument or variable reaches it.
 */
export async function runConvertCharts({ argv, env, write, deps = {} }) {
  const { apply, help } = parseConvertArgs(argv);
  if (help) {
    write(CONVERT_USAGE);
    return 0;
  }
  if (apply && !(deps.restoresConversions ?? BACKUP_RESTORES_CONVERSIONS))
    throw new ConvertChartsError("restore-not-ready");
  const store = (deps.createStore ?? createPostgresStore)(
    await storeOptions(env),
  );
  try {
    if (!(await store.ready())) throw new ConvertChartsError("store-not-ready");
    const totals = await runChartConversion({
      conversion: (deps.createConversion ?? createChartConversionServices)({
        store,
      }),
      apply,
      report: (entry) => write({ chartConversion: "document", ...entry }),
    });
    const failed = Object.keys(totals.failed).length > 0;
    write({
      chartConversion: failed ? "incomplete" : apply ? "complete" : "preview",
      ...totals,
    });
    return failed ? 1 : 0;
  } finally {
    await store.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    process.exitCode = await runConvertCharts({
      argv: process.argv.slice(2),
      env: process.env,
      write: (line) =>
        console.log(typeof line === "string" ? line : JSON.stringify(line)),
    });
  } catch (error) {
    // Codes and fixed messages only: never a connection string or content.
    const known = error instanceof ConvertChartsError;
    const code =
      known || error instanceof StoreError ? error.code : "unexpected";
    if (known) console.error(error.message);
    console.error(JSON.stringify({ chartConversion: "failed", code }));
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
