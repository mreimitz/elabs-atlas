import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import {
  createOperatorExportServices,
  OPERATOR_EXPORT_LIMITS,
  OPERATOR_EXPORT_MANIFEST_NAME,
} from "../server/managed/operator-export-services.mjs";
import { createEntraIdentity } from "../server/managed/identity.mjs";
import { validateIdentityConfig } from "../server/managed/identity-config.mjs";
import {
  CliError,
  checkOutputDirectory,
  createOutputRoot,
  safeRelativePath,
  unsafeParentReason,
  writeExclusive,
  writeTreeFile,
} from "./managed-output.mjs";

/**
 * Operator CLI for the managed operator export (the mirror of
 * scripts/import-managed.mjs). Preview is the default and writes nothing;
 * writing needs --apply together with the reviewed preview's --expect-plan
 * digest. --out is mandatory and must not exist: the export creates it with
 * mode 0700 inside a parent owned by the operator or root that others cannot
 * tamper with. Files are created exclusively (never overwritten), symlinks are
 * never followed, and the manifest is written last as the completion marker.
 *
 * Preview and apply each stop as a whole after an overall time limit of 15
 * minutes (DG-270); --time-limit <minutes> may only shorten it. Running out of
 * time prints how to export a smaller part, exits 1 and writes nothing.
 *
 *   node scripts/export-managed.mjs --actor <subject uuid> --out <dir> \
 *     [--folder <uuid>] [--include-history] [--time-limit <minutes>] [--json]
 *   node scripts/export-managed.mjs ... --apply --expect-plan <sha256:...>
 */
// Output-directory safety is shared with the backup CLIs (managed-output.mjs).
export const ExportCliError = CliError;
export { checkOutputDirectory, safeRelativePath, unsafeParentReason };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The overall time limit in whole minutes (15); --time-limit may only shorten it.
export const EXPORT_TIME_LIMIT_MINUTES =
  OPERATOR_EXPORT_LIMITS.maxDurationMs / 60000;
const USAGE =
  "Usage: node scripts/export-managed.mjs --actor <uuid> --out <new dir, must not exist> [--folder <uuid>] [--include-history] [--time-limit <minutes>] [--apply --expect-plan <digest>] [--json]";

export function parseExportArgs(argv) {
  const out = {
    actorId: null,
    folderId: null,
    out: null,
    expectPlan: null,
    apply: false,
    json: false,
    includeHistory: false,
    timeLimitMinutes: null,
  };
  const valued = {
    "--actor": "actorId",
    "--folder": "folderId",
    "--out": "out",
    "--expect-plan": "expectPlan",
    "--time-limit": "timeLimitMinutes",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") out.apply = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--include-history") out.includeHistory = true;
    else if (Object.hasOwn(valued, arg)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new ExportCliError("usage", `${arg} needs a value. ${USAGE}`);
      if (out[valued[arg]] !== null)
        throw new ExportCliError("usage", `${arg} was given twice.`);
      out[valued[arg]] = value;
    } else
      throw new ExportCliError("usage", `Unexpected argument ${arg}. ${USAGE}`);
  }
  if (!uuid.test(out.actorId ?? ""))
    throw new ExportCliError(
      "usage",
      `--actor must be a lowercase UUID. ${USAGE}`,
    );
  if (out.folderId !== null && !uuid.test(out.folderId))
    throw new ExportCliError(
      "usage",
      `--folder must be a lowercase UUID. ${USAGE}`,
    );
  if (out.out === null || !out.out.length)
    throw new ExportCliError(
      "usage",
      `--out is required: a directory that does not exist yet. ${USAGE}`,
    );
  if (out.expectPlan !== null && !out.apply)
    throw new ExportCliError("usage", "--expect-plan requires --apply.");
  if (out.apply && out.expectPlan === null)
    throw new ExportCliError(
      "usage",
      "--apply requires --expect-plan <digest> from a reviewed preview.",
    );
  if (out.expectPlan !== null && !/^sha256:[a-f0-9]{64}$/.test(out.expectPlan))
    throw new ExportCliError("usage", "--expect-plan must be a plan digest.");
  if (out.timeLimitMinutes !== null) {
    // Whole minutes only; the limit may be shortened for one run, never
    // lengthened (owner decision 2026-11-01).
    const minutes = /^[1-9][0-9]{0,5}$/.test(out.timeLimitMinutes)
      ? Number(out.timeLimitMinutes)
      : NaN;
    if (!(minutes <= EXPORT_TIME_LIMIT_MINUTES))
      throw new ExportCliError(
        "usage",
        `--time-limit may only shorten the export's overall time limit of ${EXPORT_TIME_LIMIT_MINUTES} minutes, never lengthen it: give a whole number of minutes from 1 to ${EXPORT_TIME_LIMIT_MINUTES}.`,
      );
    out.timeLimitMinutes = minutes;
  }
  return out;
}

/** Explicit configuration only: no PG* defaults, no ambient identity, no simulated actor. */
export function loadExportEnvironment(env) {
  const connectionString = env.ATLAS_EXPORT_DATABASE_URL;
  if (!connectionString)
    throw new ExportCliError(
      "database-config-required",
      "Set ATLAS_EXPORT_DATABASE_URL to the managed database. The export never falls back to defaults.",
    );
  const tls = env.ATLAS_EXPORT_DATABASE_TLS ?? "verify";
  if (!["verify", "disable"].includes(tls))
    throw new ExportCliError(
      "database-config-required",
      "ATLAS_EXPORT_DATABASE_TLS must be verify or disable.",
    );
  const identityConfigPath = env.ATLAS_EXPORT_IDENTITY_CONFIG,
    clientSecret = env.ATLAS_EXPORT_CLIENT_SECRET,
    sessionToken = env.ATLAS_EXPORT_SESSION_TOKEN;
  if (!identityConfigPath || !clientSecret || !sessionToken)
    throw new ExportCliError(
      "identity-required",
      "Set ATLAS_EXPORT_IDENTITY_CONFIG, ATLAS_EXPORT_CLIENT_SECRET and ATLAS_EXPORT_SESSION_TOKEN. The operator must hold a signed-in managed session; the export never invents an identity.",
    );
  return Object.freeze({
    connectionString,
    caPath: env.ATLAS_EXPORT_DATABASE_CA || null,
    tls,
    identityConfigPath,
    clientSecret,
    sessionToken,
  });
}

/**
 * Writes every file exclusively under the output root, verifies each written
 * file's hash, then writes the manifest last. Returns the written paths.
 */
export async function writeExportFiles(target, { files, manifest }) {
  // Non-recursive and exclusive: an entry created since the check is refused.
  const root = await createOutputRoot(target);
  const written = [];
  for (const file of files) {
    await writeTreeFile(root, file, {
      reserved: [OPERATOR_EXPORT_MANIFEST_NAME],
    });
    written.push(file.path);
  }
  await writeExclusive(
    join(root, OPERATOR_EXPORT_MANIFEST_NAME),
    Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
  );
  return { root, written };
}

/**
 * The plain message for an export that ran out of time: what happened, that
 * nothing was recorded or written, and how to export a smaller part.
 */
export function outOfTimeMessage({ minutes, folderId, includeHistory }) {
  const smaller = [
    folderId
      ? "export its subfolders one at a time with --folder <subfolder uuid>"
      : "export one folder and its subfolders at a time with --folder <folder uuid>",
    ...(includeHistory
      ? ["leave out --include-history to export only current versions"]
      : []),
  ];
  return [
    `The export ran out of time: it did not finish within its overall time limit of ${minutes} minute${minutes === 1 ? "" : "s"}, so it stopped as a whole.`,
    "Nothing was recorded and no file or directory was written.",
    `To export a smaller part, ${smaller.join(", or ")}.`,
  ].join("\n");
}

export function formatExportReport(report) {
  const lines = [
    `Atlas operator export ${report.mode}${report.scope.folderId ? ` for folder ${report.scope.folderId} and its subfolders` : " of every document you can author"}`,
    `Plan digest: ${report.planDigest}`,
  ];
  for (const item of report.items) {
    const adjusted = item.pathAdjustments.length
      ? `  (path ${item.pathAdjustments.join(", ")})`
      : "";
    lines.push(
      `  ${item.action}  ${item.path}  ${item.visibility}  ${item.documentId}@${item.revisionId}  ${item.byteLength} bytes${adjusted}`,
    );
  }
  const history = report.scope.history === "exported";
  if (history)
    for (const item of report.items)
      for (const r of item.revisions ?? [])
        lines.push(
          `    revision ${r.index}  ${r.path}  ${r.contentHash}  ${r.byteLength} bytes`,
        );
  lines.push(
    `Summary: ${report.summary.documents} documents, ${report.summary.bytes} bytes, ${report.summary.adjustedPaths} adjusted paths${history ? `, ${report.summary.revisions} revisions (${report.summary.historyBytes} bytes)` : ""}`,
    "Included: current revisions of documents you author or contribute to, and your own private drafts. Other users' private drafts are never included.",
    history
      ? "History: every revision of those documents that you may read, oldest first, as exact bytes under history/. Not exported: permissions, publications and assets."
      : "Not exported: revision history, permissions, publications and assets.",
  );
  if (report.mode === "preview")
    lines.push(
      `Nothing was written. To write exactly this plan, rerun with --apply --expect-plan ${report.planDigest}`,
    );
  else
    lines.push(
      `Export ${report.exportId} recorded at ${report.exportedAt}; manifest: ${OPERATOR_EXPORT_MANIFEST_NAME}`,
    );
  return lines.join("\n");
}

export async function runExportCli({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
}) {
  const args = parseExportArgs(argv);
  const config = loadExportEnvironment(env);
  // Checked before any database work, and again before writing.
  await checkOutputDirectory(args.out, cwd);
  let identityInput;
  try {
    identityInput = JSON.parse(
      await readFile(resolve(cwd, config.identityConfigPath), "utf8"),
    );
  } catch {
    throw new ExportCliError(
      "identity-required",
      "Identity configuration is unreadable.",
    );
  }
  const identityConfig = validateIdentityConfig({
    ...identityInput,
    clientSecret: config.clientSecret,
  });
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
  let result;
  try {
    if (!(await store.ready()))
      throw new ExportCliError(
        "store-not-ready",
        "The managed database schema is not ready.",
      );
    const identity = (deps.createIdentity ?? createEntraIdentity)({
      config: identityConfig,
      store,
    });
    const actor = await identity.authenticate({
      sessionToken: config.sessionToken,
    });
    if (actor.id !== args.actorId)
      throw new ExportCliError(
        "actor-mismatch",
        "The signed-in session does not belong to --actor.",
      );
    const exports = (
      deps.createOperatorExportServices ?? createOperatorExportServices
    )({
      store,
      tenantId: identityConfig.tenantId,
      ...(args.timeLimitMinutes !== null
        ? { timeLimitMs: args.timeLimitMinutes * 60000 }
        : {}),
    });
    const request = {
      actor,
      folderId: args.folderId,
      requestId: `operator-export-${randomUUID()}`,
      ...(args.includeHistory ? { includeHistory: true } : {}),
    };
    try {
      if (!args.apply) return await exports.preview(request);
      // Refuse before the audit is recorded if --out appeared meanwhile.
      await checkOutputDirectory(args.out, cwd);
      result = await exports.apply({
        ...request,
        expectedPlanDigest: args.expectPlan,
      });
    } catch (error) {
      // Out of time: the service recorded no receipt and returned no byte,
      // and nothing has been written here, so --out still does not exist.
      if (error?.code === "deadline-exceeded")
        throw new ExportCliError(
          "deadline-exceeded",
          outOfTimeMessage({
            minutes: args.timeLimitMinutes ?? EXPORT_TIME_LIMIT_MINUTES,
            folderId: args.folderId,
            includeHistory: args.includeHistory,
          }),
        );
      throw error;
    }
  } finally {
    await store.close();
  }
  // The audit receipt is committed before any byte is written locally.
  const target = await checkOutputDirectory(args.out, cwd);
  await writeExportFiles(target, result);
  return result.report;
}

/**
 * The command line: prints the report (or a fixed failure message) and
 * returns the exit code, 0 on success, 2 for a usage error and 1 for a refused
 * or failed run (including running out of time).
 */
export async function mainExportCli({
  argv,
  env,
  cwd,
  deps,
  stdout = (text) => console.log(text),
  stderr = (text) => console.error(text),
}) {
  const json = argv.includes("--json");
  try {
    const report = await runExportCli({ argv, env, cwd, deps });
    stdout(json ? JSON.stringify(report, null, 2) : formatExportReport(report));
    return 0;
  } catch (error) {
    // Codes and fixed messages only: never echo connection strings, tokens or YAML.
    const code = typeof error?.code === "string" ? error.code : "export-failed";
    const message =
      error instanceof ExportCliError
        ? error.message
        : `Export failed (${code}).`;
    if (json) stderr(JSON.stringify({ export: "failed", code }));
    else stderr(message);
    return code === "usage" ? 2 : 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  process.exitCode = await mainExportCli({
    argv: process.argv.slice(2),
    env: process.env,
  });
