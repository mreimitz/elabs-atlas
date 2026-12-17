import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import {
  BACKUP_MANIFEST_NAME,
  backupManifestFiles,
} from "../server/managed/backup-export-services.mjs";
import {
  createRestoreServices,
  RESTORE_LIMITS,
  RESTORABLE_KINDS,
  selectBackupItems,
} from "../server/managed/restore-services.mjs";
import { RESTORE_DETAIL_PARTS } from "../server/managed/restore-details.mjs";
import { createEntraIdentity } from "../server/managed/identity.mjs";
import { validateIdentityConfig } from "../server/managed/identity-config.mjs";
import { readBoundedFile, terminalJson } from "./import-managed.mjs";

/**
 * DG-80 operator restore CLI (owner decision 2026-11-24, Q2; operator-only
 * shape: supervisor decision 2026-11-24, pending owner review). Puts chosen
 * documents of a nightly backup, or all of them, back into the running server
 * without overwriting anything. Preview is the default; writing needs --apply
 * together with the reviewed preview's --expect-plan digest.
 *
 *   node scripts/restore-managed.mjs --backup <dir> --actor <subject uuid> \
 *     (--document <uuid>... | --path <backup path>... | --all) \
 *     [--fallback-folder <uuid>] [--json]
 *   node scripts/restore-managed.mjs ... --apply --expect-plan <sha256:...>
 *
 * Before anything is planned, every file the backup manifest lists is read and
 * checked against its hash; any mismatch, missing file, symlink or path outside
 * the backup refuses the whole run. The operator must be a signed-in Atlas
 * administrator (the session belongs to --actor); the database credential and
 * that session are the authority. The CLI never writes local files.
 */
export class RestoreCliError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^sha256:[a-f0-9]{64}$/;
const USAGE =
  "Usage: node scripts/restore-managed.mjs --backup <dir> --actor <uuid> (--document <uuid>... | --path <path>... | --all) [--fallback-folder <uuid>] [--apply --expect-plan <digest>] [--json]";
// A backup manifest lists every file; 64 MiB covers the largest supported backup.
const MANIFEST_MAX_BYTES = 64 * 1024 * 1024;
/**
 * DG-80 (lead decision 2026-12-01): the operator's session must have been
 * created at most this long ago. In the Azure restore job the session token
 * is readable by whoever may read job executions, so a restore only accepts a
 * fresh sign-in, and the runbook signs out right after.
 */
export const RESTORE_SESSION_MAX_AGE_MS = 15 * 60 * 1000;

export function parseRestoreArgs(argv) {
  const out = {
    backup: null,
    actorId: null,
    fallbackFolderId: null,
    expectPlan: null,
    documentIds: [],
    paths: [],
    all: false,
    apply: false,
    json: false,
  };
  const valued = {
    "--backup": "backup",
    "--actor": "actorId",
    "--fallback-folder": "fallbackFolderId",
    "--expect-plan": "expectPlan",
  };
  const repeated = { "--document": "documentIds", "--path": "paths" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") out.apply = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--all") out.all = true;
    else if (Object.hasOwn(valued, arg) || Object.hasOwn(repeated, arg)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new RestoreCliError("usage", `${arg} needs a value. ${USAGE}`);
      if (Object.hasOwn(repeated, arg)) {
        if (out[repeated[arg]].includes(value))
          throw new RestoreCliError(
            "usage",
            `${arg} ${value} was given twice.`,
          );
        out[repeated[arg]].push(value);
      } else {
        if (out[valued[arg]] !== null)
          throw new RestoreCliError("usage", `${arg} was given twice.`);
        out[valued[arg]] = value;
      }
    } else
      throw new RestoreCliError("usage", `Unknown argument ${arg}. ${USAGE}`);
  }
  if (out.backup === null)
    throw new RestoreCliError("usage", `--backup is required. ${USAGE}`);
  if (!uuid.test(out.actorId ?? ""))
    throw new RestoreCliError(
      "usage",
      `--actor must be a lowercase UUID. ${USAGE}`,
    );
  if (out.fallbackFolderId !== null && !uuid.test(out.fallbackFolderId))
    throw new RestoreCliError(
      "usage",
      "--fallback-folder must be a lowercase UUID.",
    );
  if (out.documentIds.some((id) => !uuid.test(id)))
    throw new RestoreCliError("usage", "--document must be a lowercase UUID.");
  const modes = [out.documentIds.length > 0, out.paths.length > 0, out.all];
  if (modes.filter(Boolean).length !== 1)
    throw new RestoreCliError(
      "usage",
      `Choose exactly one of --document, --path or --all. ${USAGE}`,
    );
  if (out.expectPlan !== null && !out.apply)
    throw new RestoreCliError("usage", "--expect-plan requires --apply.");
  if (out.apply && out.expectPlan === null)
    throw new RestoreCliError(
      "usage",
      "--apply requires --expect-plan <digest> from a reviewed preview.",
    );
  if (out.expectPlan !== null && !SHA256.test(out.expectPlan))
    throw new RestoreCliError("usage", "--expect-plan must be a plan digest.");
  return out;
}

/** Explicit configuration only: no PG* defaults, no ambient identity, no simulated actor. */
export function loadRestoreEnvironment(env) {
  const connectionString = env.ATLAS_RESTORE_DATABASE_URL;
  if (!connectionString)
    throw new RestoreCliError(
      "database-config-required",
      "Set ATLAS_RESTORE_DATABASE_URL to the managed database. The restore never falls back to defaults.",
    );
  const tls = env.ATLAS_RESTORE_DATABASE_TLS ?? "verify";
  if (!["verify", "disable"].includes(tls))
    throw new RestoreCliError(
      "database-config-required",
      "ATLAS_RESTORE_DATABASE_TLS must be verify or disable.",
    );
  const identityConfigPath = env.ATLAS_RESTORE_IDENTITY_CONFIG || null,
    identityConfigJson = env.ATLAS_RESTORE_IDENTITY_CONFIG_JSON || null,
    clientSecret = env.ATLAS_RESTORE_CLIENT_SECRET,
    sessionToken = env.ATLAS_RESTORE_SESSION_TOKEN;
  if (
    (identityConfigPath === null) === (identityConfigJson === null) ||
    !clientSecret ||
    !sessionToken
  )
    throw new RestoreCliError(
      "identity-required",
      "Set ATLAS_RESTORE_IDENTITY_CONFIG (a file) or ATLAS_RESTORE_IDENTITY_CONFIG_JSON (its JSON), not both, and ATLAS_RESTORE_CLIENT_SECRET and ATLAS_RESTORE_SESSION_TOKEN. The operator must hold a signed-in administrator session; the restore never invents an identity.",
    );
  if (identityConfigJson !== null && identityConfigJson.length > 65536)
    throw new RestoreCliError(
      "identity-required",
      "Identity configuration is unreadable.",
    );
  return Object.freeze({
    connectionString,
    caPath: env.ATLAS_RESTORE_DATABASE_CA || null,
    tls,
    identityConfigPath,
    identityConfigJson,
    clientSecret,
    sessionToken,
  });
}

/** A manifest path: relative, "/"-separated, no empty, "." or ".." segment, no backslash or NUL. */
export function validBackupPath(path) {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    Buffer.byteLength(path) <= RESTORE_LIMITS.maxPathBytes &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    path
      .split("/")
      .every((segment) => segment && segment !== "." && segment !== "..")
  );
}

const integrityFailed = (detail) =>
  new RestoreCliError(
    "backup-integrity-failed",
    `The backup failed its integrity check (${detail}). Nothing was restored.`,
  );

/**
 * The real path of one manifest file: a regular file reached without any symlink,
 * inside the backup directory. Anything else refuses the run.
 */
async function backupFile(rootReal, path) {
  if (!validBackupPath(path)) throw integrityFailed("invalid path");
  const joined = join(rootReal, ...path.split("/"));
  let real;
  try {
    real = await realpath(joined);
  } catch {
    throw integrityFailed("missing file");
  }
  const rel = relative(rootReal, real);
  if (
    real !== joined ||
    !rel ||
    rel === ".." ||
    rel.startsWith(`..${sep}`) ||
    isAbsolute(rel)
  )
    throw integrityFailed("path outside the backup");
  if (!(await lstat(joined)).isFile()) throw integrityFailed("not a file");
  return joined;
}

async function hashFile(path) {
  const hash = createHash("sha256");
  await new Promise((done, fail) => {
    const stream = createReadStream(path, {
      flags: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    });
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", fail);
    stream.on("end", done);
  }).catch(() => {
    throw integrityFailed("unreadable file");
  });
  return `sha256:${hash.digest("hex")}`;
}

/**
 * Reads the backup manifest (a regular file, never a symlink), verifies every file
 * it lists against its hash, and returns the manifest, its own hash and the
 * directory's real path. Any failure refuses the whole run before planning.
 */
export async function readVerifiedBackup(dir, cwd = process.cwd()) {
  const rootReal = await realpath(resolve(cwd, dir)).catch(() => {
    throw new RestoreCliError("backup-unreadable", "Cannot read --backup.");
  });
  const manifestPath = join(rootReal, BACKUP_MANIFEST_NAME);
  const info = await lstat(manifestPath).catch(() => null);
  if (!info?.isFile())
    throw new RestoreCliError(
      "backup-manifest-invalid",
      `${BACKUP_MANIFEST_NAME} is missing from --backup or is not a regular file.`,
    );
  let bytes, manifest;
  try {
    bytes = await readBoundedFile(
      manifestPath,
      BACKUP_MANIFEST_NAME,
      MANIFEST_MAX_BYTES,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    manifest = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
  } catch {
    throw new RestoreCliError(
      "backup-manifest-invalid",
      `${BACKUP_MANIFEST_NAME} is not a readable backup manifest.`,
    );
  }
  if (
    !manifest ||
    typeof manifest !== "object" ||
    !Array.isArray(manifest.items)
  )
    throw new RestoreCliError(
      "backup-manifest-invalid",
      `${BACKUP_MANIFEST_NAME} is not a backup manifest.`,
    );
  const seen = new Set();
  for (const f of backupManifestFiles(manifest)) {
    if (typeof f.contentHash !== "string" || !SHA256.test(f.contentHash))
      throw integrityFailed("invalid hash");
    if (seen.has(f.path)) throw integrityFailed("file listed twice");
    seen.add(f.path);
    const file = await backupFile(rootReal, f.path);
    if ((await hashFile(file)) !== f.contentHash)
      throw integrityFailed("hash mismatch");
  }
  const manifestHash = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  return { rootReal, manifest, manifestHash };
}

/** The bytes of one listed file, read again in place and never past its listed length. */
async function readListedFile(rootReal, entry) {
  const file = await backupFile(rootReal, entry?.path);
  try {
    return await readBoundedFile(
      file,
      entry.path,
      Number.isSafeInteger(entry.byteLength) ? entry.byteLength : 0,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch {
    throw integrityFailed("file changed size");
  }
}

/**
 * DG-572: what the backup holds beside the documents' text, for the service: the manifest's
 * parts, and a reader of one file they list. A path no part lists is never read.
 */
export function backupDetails(rootReal, manifest) {
  const listed = new Set(backupManifestFiles(manifest).map((f) => f.path));
  return {
    sections: Object.fromEntries(
      Object.keys(RESTORE_DETAIL_PARTS).map((name) => [
        name,
        manifest[name] ?? null,
      ]),
    ),
    read: async (entry) => {
      if (!listed.has(entry?.path)) throw integrityFailed("file not listed");
      return readListedFile(rootReal, entry);
    },
  };
}

/** The selected items with their bytes, re-checked by the service. */
export async function readSelectedItems(rootReal, items) {
  const out = [];
  let total = 0;
  for (const entry of items) {
    const limit = Number.isSafeInteger(entry?.byteLength)
      ? entry.byteLength
      : 0;
    total += limit;
    if (total > RESTORE_LIMITS.maxTotalBytes)
      throw new RestoreCliError(
        "capacity-exceeded",
        `The selection exceeds ${RESTORE_LIMITS.maxTotalBytes} bytes; restore fewer documents at a time.`,
      );
    out.push({ entry, bytes: await readListedFile(rootReal, entry) });
  }
  return out;
}

// Paths and titles are data: control and bidi characters are shown escaped.
const printable = (value) =>
  [...String(value)]
    .map((ch) => {
      const c = ch.codePointAt(0);
      return c < 0x20 ||
        (c >= 0x7f && c <= 0x9f) ||
        c === 0x061c ||
        c === 0x200e ||
        c === 0x200f ||
        (c >= 0x2028 && c <= 0x202e) ||
        (c >= 0x2066 && c <= 0x2069)
        ? `\\u${c.toString(16).padStart(4, "0")}`
        : ch;
    })
    .join("");

// What comes back with a document, and what does not, in the order shown.
const DETAIL_LABELS = Object.freeze({
  pictures: "pictures",
  blocks: "blocks",
  tags: "tags",
  comments: "comments",
  mediaPictures: "Media pictures",
  importedFile: "imported file",
  picturesMissing: "pictures missing",
  blocksMissing: "blocks missing",
  commentsLeftOut: "comments left out",
});

/**
 * The terminal report. `{ titles: false }` (the Azure restore job, whose
 * console log goes to Log Analytics) names each item by its document ID
 * instead of its backup path and title, so no title reaches the log.
 */
export function formatRestoreReport(report, { titles = true } = {}) {
  const lines = [
    `Atlas restore ${report.mode} of backup manifest ${report.manifestHash}`,
    `Plan digest: ${report.planDigest}`,
  ];
  const nameOf = (item) =>
    titles
      ? `${printable(item.path)}  "${printable(item.title)}"`
      : `document ${printable(String(item.sourceDocumentId))}`;
  for (const item of report.items) {
    const outcome = item.result ? ` -> ${item.result}` : "";
    const where =
      item.action === "create"
        ? item.folderSource === "parent"
          ? `new chart of ${item.parentDocumentId}, ${item.visibility}`
          : `new document in ${item.folderSource} folder ${item.folderId}, ${item.visibility}`
        : item.action === "append"
          ? `new version of ${item.targetDocumentId}`
          : null;
    const detail = [
      where,
      item.disposition === "private-draft" ? "private draft" : null,
      item.reason,
      item.valid === false ? `${item.diagnosticCount} diagnostics` : null,
      ...Object.entries(DETAIL_LABELS)
        .filter(([key]) => item.details?.[key])
        .map(([key, label]) => `${item.details[key]} ${label}`),
      item.picturesRefused ? `${item.picturesRefused} pictures refused` : null,
      item.code,
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(
      `  ${item.action}${outcome}  ${nameOf(item)}${detail ? `  (${detail})` : ""}`,
    );
  }
  // What the operator still has to see to, in one place and with each reason.
  const left = report.items.filter(
    (i) => i.action === "rejected" || i.result === "failed",
  );
  if (left.length)
    lines.push(
      `${report.mode === "preview" ? "Will not be restored" : "Not restored"} (${left.length}):`,
      ...left.map(
        (i) => `  ${i.code ?? i.reason ?? "unavailable"}  ${nameOf(i)}`,
      ),
    );
  lines.push(
    `Summary: ${JSON.stringify(report.results ?? report.summary)}`,
    `Restored kinds: ${RESTORABLE_KINDS.join(", ")}. Not restored: ${report.scope.notRestored.join(", ")}.`,
    ...(report.backupLacks?.length
      ? [
          `This backup holds no ${report.backupLacks.join(", no ")}: there was none, or an older release made it.`,
        ]
      : []),
    "Nothing existing was overwritten or deleted; every write is a new version or a new document.",
  );
  if (report.mode === "preview")
    lines.push(
      `Nothing was written. To apply exactly this plan, rerun with --apply --expect-plan ${report.planDigest}`,
    );
  return lines.join("\n");
}

export async function runRestoreCli({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
  now = () => Date.now(),
}) {
  const args = parseRestoreArgs(argv);
  const config = loadRestoreEnvironment(env);
  const { rootReal, manifest, manifestHash } = await readVerifiedBackup(
    args.backup,
    cwd,
  );
  let selected;
  try {
    selected = selectBackupItems(manifest, {
      documentIds: args.documentIds,
      paths: args.paths,
      all: args.all,
    });
  } catch (error) {
    throw new RestoreCliError(
      error?.code === "not-in-backup" ? "not-in-backup" : "usage",
      error?.code === "not-in-backup"
        ? "A named document or path is not in this backup."
        : "The selection is not valid for this backup.",
    );
  }
  const items = await readSelectedItems(rootReal, selected);
  let identityInput;
  try {
    identityInput = JSON.parse(
      config.identityConfigJson ??
        (await readFile(resolve(cwd, config.identityConfigPath), "utf8")),
    );
  } catch {
    throw new RestoreCliError(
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
  try {
    if (!(await store.ready()))
      throw new RestoreCliError(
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
      throw new RestoreCliError(
        "actor-mismatch",
        "The signed-in session does not belong to --actor.",
      );
    const at = now();
    const session = await store.transaction((tx) =>
      tx.sessions.getValid({
        id: actor.sessionId,
        version: actor.sessionVersion,
        now: new Date(at),
      }),
    );
    const createdAt = Date.parse(session?.createdAt ?? "");
    if (
      !Number.isFinite(createdAt) ||
      at - createdAt > RESTORE_SESSION_MAX_AGE_MS
    )
      throw new RestoreCliError(
        "session-too-old",
        `A restore needs a session signed in within the last ${RESTORE_SESSION_MAX_AGE_MS / 60000} minutes. Sign out, sign in again and pass the new session.`,
      );
    const restores = (deps.createRestoreServices ?? createRestoreServices)({
      store,
      tenantId: identityConfig.tenantId,
      ...(deps.administratorEvidence
        ? { administratorEvidence: deps.administratorEvidence }
        : {}),
    });
    const request = {
      actor,
      backup: {
        format: manifest.format,
        formatVersion: manifest.formatVersion,
        tenantId: manifest.tenantId,
        manifestHash,
        areas: manifest.areas,
        items,
        details: backupDetails(rootReal, manifest),
      },
      ...(args.fallbackFolderId
        ? { fallbackFolderId: args.fallbackFolderId }
        : {}),
      requestId: `restore-${randomUUID()}`,
    };
    return args.apply
      ? await restores.apply({
          ...request,
          expectedPlanDigest: args.expectPlan,
        })
      : await restores.preview(request);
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
    const report = await runRestoreCli({
      argv: process.argv.slice(2),
      env: process.env,
    });
    console.log(json ? terminalJson(report) : formatRestoreReport(report));
    if (report.items.some((i) => i.result === "failed")) process.exitCode = 1;
  } catch (error) {
    // Codes and fixed messages only: never echo connection strings, tokens or YAML.
    const code =
      typeof error?.code === "string" ? error.code : "restore-failed";
    const message =
      error instanceof RestoreCliError
        ? error.message
        : `Restore failed (${code}).`;
    if (json) console.error(JSON.stringify({ restore: "failed", code }));
    else console.error(message);
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
