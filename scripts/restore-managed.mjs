import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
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
import { createTableRowServices } from "../server/managed/table-row-services.mjs";
import { configureTableGraph } from "../server/managed/table-graph.mjs";
import { tableLimits } from "../server/managed/table-rows.mjs";
import { createEntraIdentity } from "../server/managed/identity.mjs";
import { validateIdentityConfig } from "../server/managed/identity-config.mjs";
import {
  DUMP_FILE,
  isWaitingStore,
  readDumpLines,
} from "../server/managed/table-rows-dump.mjs";
import { readBoundedFile, terminalJson } from "./import-managed.mjs";
import { dumpFileLines } from "./backup-table-rows.mjs";
import { CliError } from "./managed-output.mjs";
import {
  ANSWER_CLASH,
  applyTableRowsDump,
  countWithoutAuthorAhead,
} from "./restore-table-rows.mjs";
import {
  restoreTestFailure,
  restoreTestLine,
  restoreTestOutcome,
} from "./restore-test.mjs";

/**
 * DG-80 operator restore CLI (owner decision 2026-11-24, Q2; operator-only
 * shape: supervisor decision 2026-11-24, pending owner review). Puts chosen
 * documents of a nightly backup, or all of them, back into the running server
 * without overwriting anything. Preview is the default; writing needs --apply
 * together with the reviewed preview's --expect-plan digest.
 *
 *   node scripts/restore-managed.mjs --backup <dir> --actor <subject uuid> \
 *     (--document <uuid>... | --path <backup path>... | --all) \
 *     [--fallback-folder <uuid>] [--skip-review-history] [--json]
 *   node scripts/restore-managed.mjs ... --apply --expect-plan <sha256:...>
 *   node scripts/restore-managed.mjs ... --test
 *   node scripts/restore-managed.mjs --actor <subject uuid> \
 *     --record-database-test passed|failed
 *
 * Before anything is planned, every file the backup manifest lists is read and
 * checked against its hash; any mismatch, missing file, symlink or path outside
 * the backup refuses the whole run. The operator must be a signed-in Atlas
 * administrator (the session belongs to --actor); the database credential and
 * that session are the authority. The CLI never writes local files.
 *
 * A document comes back with its published versions and proposals;
 * --skip-review-history restores the texts and their parts alone.
 *
 * DG-594: a table comes back with its rows. Its definition is a document of
 * the backup; its rows, links and change log are in the nightly row dump
 * outside git (scripts/backup-table-rows.mjs, docs/managed-runbooks.md 8c).
 * A selection that holds a table needs --table-rows <dump>, or
 * --without-table-rows to bring the definitions back empty on purpose. The
 * dump is verified before the database is opened; after the documents are
 * written, the rows of each table that kept its ID come back in one
 * transaction, never overwriting (scripts/restore-table-rows.mjs).
 *
 * DG-572: --test is a restore test: the same checks and the same plan as a
 * preview, no content written, and how it ended recorded (scripts/
 * restore-test.mjs). --record-database-test records a test restore of the
 * database that the operator did into a separate server
 * (docs/managed-runbooks.md, 8b), which this CLI cannot see.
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
  "Usage: node scripts/restore-managed.mjs --backup <dir> --actor <uuid> (--document <uuid>... | --path <path>... | --all) [--fallback-folder <uuid>] [--skip-review-history] [--table-rows <dump> | --without-table-rows] [--test | --apply --expect-plan <digest>] [--json]\n       node scripts/restore-managed.mjs --actor <uuid> --record-database-test passed|failed [--json]";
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
    skipReviewHistory: false,
    test: false,
    recordDatabaseTest: null,
    tableRows: null,
    withoutTableRows: false,
  };
  const valued = {
    "--backup": "backup",
    "--actor": "actorId",
    "--fallback-folder": "fallbackFolderId",
    "--expect-plan": "expectPlan",
    "--record-database-test": "recordDatabaseTest",
    "--table-rows": "tableRows",
  };
  const repeated = { "--document": "documentIds", "--path": "paths" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") out.apply = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--all") out.all = true;
    else if (arg === "--skip-review-history") out.skipReviewHistory = true;
    else if (arg === "--test") out.test = true;
    else if (arg === "--without-table-rows") out.withoutTableRows = true;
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
  if (out.recordDatabaseTest !== null) {
    if (!["passed", "failed"].includes(out.recordDatabaseTest))
      throw new RestoreCliError(
        "usage",
        "--record-database-test must be passed or failed.",
      );
    const given = argv.filter((arg) => arg.startsWith("--"));
    if (
      given.some(
        (arg) => !["--record-database-test", "--actor", "--json"].includes(arg),
      )
    )
      throw new RestoreCliError(
        "usage",
        `--record-database-test only takes --actor and --json: it records a test that is already done. ${USAGE}`,
      );
    if (!uuid.test(out.actorId ?? ""))
      throw new RestoreCliError(
        "usage",
        `--actor must be a lowercase UUID. ${USAGE}`,
      );
    return out;
  }
  if (out.test && out.apply)
    throw new RestoreCliError(
      "usage",
      "--test writes no content: it cannot be combined with --apply.",
    );
  if (out.test && out.skipReviewHistory)
    throw new RestoreCliError(
      "usage",
      "--test checks everything a document comes back with: it cannot be combined with --skip-review-history.",
    );
  if (out.test && (out.tableRows !== null || out.withoutTableRows))
    throw new RestoreCliError(
      "usage",
      "--test checks the documents of the backup: it takes neither --table-rows nor --without-table-rows.",
    );
  if (out.tableRows !== null && out.withoutTableRows)
    throw new RestoreCliError(
      "usage",
      "Choose --table-rows <dump> or --without-table-rows, not both.",
    );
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
  let limits;
  try {
    limits = tableLimits(env);
  } catch (error) {
    throw new RestoreCliError("table-limits-invalid", error.message);
  }
  return Object.freeze({
    connectionString,
    tableLimits: limits,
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
 * parts, the list of parts its writer knew (null in a backup written before the list, C6c),
 * and a reader of one file they list. A path no part lists is never read.
 */
export function backupDetails(rootReal, manifest) {
  const listed = new Set(backupManifestFiles(manifest).map((f) => f.path));
  return {
    known: manifest.parts === undefined ? null : manifest.parts,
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

// The same for its published versions and the proposals made for it.
const HISTORY_LABELS = Object.freeze({
  publications: "published versions",
  proposals: "proposals",
  openProposals: "of them open",
  draftsBeside: "drafts back beside it, private to their authors",
});
const LINK_LABELS = Object.freeze({
  "copied-from": "what it was copied from",
  "published-as": "the document it was published as",
  "theme-package": "its theme package",
  "theme-package-members": "designs of its draft package",
});
const inWords = (reason) => reason.replaceAll("-", " ");
// Refusals that need more than their code to be acted on, in words.
const REASON_WORDS = Object.freeze({
  "fallback-unreadable-by-author":
    "its author cannot read the fallback folder and has no Personal area here; Atlas grants nobody a folder, so give them access or let them sign in once, then preview again",
  "fallback-unreadable-by-owner":
    "its text does not check, so it would come back as its owner's private draft, but its owner cannot read the fallback folder and has no Personal area here; Atlas grants nobody a folder, so give them access or let them sign in once, then preview again",
  "table-of-a-chart-not-supported-yet":
    "a chart's own data table cannot be restored from a backup yet; only the chart and its document can",
});
const leftOut = (what, reasons) =>
  Object.entries(reasons ?? {}).map(
    ([reason, count]) =>
      `${count} ${what} left out: ${inWords(String(reason))}`,
  );
function historyWords(history) {
  if (!history) return [];
  return [
    ...Object.entries(HISTORY_LABELS)
      .filter(([key]) => history[key])
      .map(([key, label]) => `${history[key]} ${label}`),
    history.keepsNewestVersion ? "keeps its newest version" : null,
    history.backBeside
      ? `back beside document ${printable(String(history.backBeside.documentId))}, private to its author: ${inWords(history.backBeside.reason)}`
      : null,
    ...leftOut("published versions", history.publicationsLeftOut),
    ...leftOut("proposals", history.proposalsLeftOut),
    ...(history.linksLeftOut ?? []).map(
      (link) => `not linked to ${LINK_LABELS[link] ?? "another document"}`,
    ),
  ];
}

/**
 * DG-591: a backup carries neither who a document is shared with nor whether
 * its rows may be downloaded (owner decision 2026-11-24), so a table made
 * anew starts without the first and with the second allowed.
 */
const TABLE_SHARING_LINE =
  "Who a restored table is shared with, and whether its rows may be downloaded, are not part of this backup. Its owner must check both before sharing the table again.";
/** Whether the plan makes a table, or the apply made one. */
const makesTable = ({ mode, items }) =>
  items.some(
    (i) =>
      i.kind === "table" &&
      i.action === "create" &&
      (mode === "preview" || i.result === "created"),
  );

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
      REASON_WORDS[item.reason],
      item.valid === false ? `${item.diagnosticCount} diagnostics` : null,
      ...Object.entries(DETAIL_LABELS)
        .filter(([key]) => item.details?.[key])
        .map(([key, label]) => `${item.details[key]} ${label}`),
      ...historyWords(item.history),
      item.picturesRefused ? `${item.picturesRefused} pictures refused` : null,
      item.conversionsLeftOut
        ? `${item.conversionsLeftOut} chart conversion records left out`
        : null,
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
        (i) =>
          `  ${i.code ?? i.reason ?? "unavailable"}  ${nameOf(i)}${REASON_WORDS[i.reason] ? `: ${REASON_WORDS[i.reason]}` : ""}`,
      ),
    );
  lines.push(
    `Summary: ${JSON.stringify(report.results ?? report.summary)}`,
    `Restored kinds: ${RESTORABLE_KINDS.join(", ")}. Not restored: ${report.scope.notRestored.join(", ")}.`,
    ...(makesTable(report) ? [TABLE_SHARING_LINE] : []),
    ...(report.backupEmpty?.length
      ? [
          `This backup holds no ${report.backupEmpty.join(", no ")}: there were none when it was made.`,
        ]
      : []),
    ...(report.backupUnknown?.length
      ? [
          `Unknown whether there were ${report.backupUnknown.join(", ")}: an older release made this backup and did not record them.`,
        ]
      : []),
    ...(report.historySkipped
      ? ["Published versions and proposals were left out, as asked."]
      : []),
    ...(report.historyNeeds?.length
      ? [
          `Some published versions or proposals need documents that are not restored here. Add them if the backup has them, or use --all: ${report.historyNeeds.map((id) => printable(id)).join(", ")}`,
        ]
      : []),
    ...(report.folderRequests ? [folderRequestLine(report)] : []),
    ...(report.designDefaults ? [designDefaultLine(report)] : []),
    ...(report.catalogHistory ? [catalogHistoryLine(report)] : []),
    ...(report.catalogImages ? [catalogImageLine(report)] : []),
    "Nothing existing was overwritten or deleted; every write is a new version or a new document.",
  );
  if (report.tableRows) lines.push(...tableRowsWords(report.tableRows));
  if (report.mode === "preview")
    lines.push(
      `Nothing was written. To apply exactly this plan, rerun with --apply --expect-plan ${report.planDigest}`,
    );
  return lines.join("\n");
}

const REQUEST_WORDS = {
  "readers-not-in-backup":
    "were for named people, whom the backup does not name",
  "publishing-in-progress": "were halfway through publishing",
  "folders-missing": "have no folder here to belong to",
  "person-missing": "name a person this server does not know",
  "item-source-missing": "need a version that is neither here nor restored",
  "open-request-exists": "are open where another request is open",
};
/** DG-572 C3c: what became of the backup's folder publication requests, in one line. */
function folderRequestLine({ mode, folderRequests: f }) {
  const count = mode === "preview" ? f.restore : f.restored;
  const parts = [
    `${count} ${mode === "preview" ? "will come back" : "came back"}`,
    ...(f.alreadyHere ? [`${f.alreadyHere} are here already`] : []),
    ...Object.entries(f.leftOut).map(
      ([reason, n]) => `${n} ${REQUEST_WORDS[reason] ?? printable(reason)}`,
    ),
    ...(f.failed ? [`${f.failed} failed; a rerun tries them again`] : []),
  ];
  return `Folder publication requests: ${parts.join("; ")}.`;
}

const DEFAULT_KIND_WORDS = {
  theme: "theme",
  "story-template": "story design",
  "document-design": "document design",
};
/** DG-572 C6a: what became of the backup's design default choices, in one line. */
function designDefaultLine({ mode, designDefaults: d }) {
  const preview = mode === "preview";
  if (d.failed === true)
    return `Default designs: not restored (${printable(d.code ?? "unavailable")}); a rerun tries them again.`;
  const kinds = (list) =>
    list.map((k) => DEFAULT_KIND_WORDS[k] ?? printable(k)).join(", ");
  const parts = [
    `${preview ? d.restore : d.restored} earlier choices ${preview ? "will come back" : "came back"}`,
    ...(d.alreadyHere ? [`${d.alreadyHere} are here already`] : []),
    ...(d.leftOut["design-missing"]
      ? [
          `${d.leftOut["design-missing"]} name a design that is neither here nor restored`,
        ]
      : []),
    ...(d.actorsReplaced
      ? [
          `${d.actorsReplaced} were made by a person this server does not know, so they name you instead`,
        ]
      : []),
    ...(d.madeCurrent.length
      ? [
          `the default ${kinds(d.madeCurrent)} ${preview ? "will be" : "is"} the backup's again`,
        ]
      : []),
    ...(d.keptCurrent.length
      ? [`the default ${kinds(d.keptCurrent)} chosen here later stays`]
      : []),
  ];
  return `Default designs: ${parts.join("; ")}.`;
}

/** DG-572 C7b: what became of the backup's catalog changes, in one line. */
function catalogHistoryLine({ mode, catalogHistory: h }) {
  const preview = mode === "preview";
  if (h.failed === true)
    return `Catalog history: not restored (${printable(h.code ?? "unavailable")}); a rerun tries it again.`;
  const parts = [
    `${preview ? h.restore : h.restored} ${preview ? "changes will come back" : "changes came back"}`,
    ...(h.alreadyHere ? [`${h.alreadyHere} are here already`] : []),
    ...(h.actorsReplaced
      ? [
          `${h.actorsReplaced} by a person this server does not know, recorded as by you`,
        ]
      : []),
    ...(h.refused.length
      ? [
          `refused, because this server used the version for another change: ${h.refused.join(", ")}`,
        ]
      : []),
  ];
  return `Catalog history: ${parts.join("; ")}. The catalog's sources stay as they are.`;
}

/** DG-572 C7a: what became of the backup's catalog icons, in one line. */
function catalogImageLine({ mode, catalogImages: i }) {
  const preview = mode === "preview";
  if (i.failed === true)
    return `Catalog icons: not restored (${printable(i.code ?? "unavailable")}); a rerun tries them again.`;
  const parts = [
    `${preview ? i.restore : i.restored} ${preview ? "will come back" : "came back"}`,
    ...(i.alreadyHere ? [`${i.alreadyHere} are here already`] : []),
    ...(i.refused.length
      ? [
          `${i.refused.length} refused, because an icon of that name here is different: ${i.refused.map((name) => printable(name)).join(", ")}`,
        ]
      : []),
  ];
  return `Catalog icons: ${parts.join("; ")}.`;
}

const TABLE_ROWS_WORDS = Object.freeze({
  planned: (n) => `${n} rows to restore`,
  restored: (n) => `${n} rows restored`,
  skipped: () => "rows left as they are",
  "no-rows": () => "no rows in the dump",
  "new-document": () =>
    "restored as a new document; its rows stay with the table in the Trash",
  "not-written": () => "the table was not restored",
  failed: () => "rows not restored",
});

/** DG-593: what became of the published copies, by the copy's ID only. */
function copyWords({ copies = [], copiesSkipped = [] }) {
  const rows = (n) => `${n} ${n === 1 ? "row" : "rows"}`;
  return [
    ...copies.flatMap(({ storeId, leftOut, undecided, emptied }) => {
      const parts = [
        ...(leftOut
          ? [`${rows(leftOut)} left out, deleted from the table since the dump`]
          : []),
        ...(undecided
          ? [
              `${rows(undecided)} left out, because Atlas could not tell whether they were deleted since the dump`,
            ]
          : []),
        ...(emptied
          ? [
              `${emptied} ${emptied === 1 ? "cell" : "cells"} left empty, because a row they were made from is gone`,
            ]
          : []),
      ];
      return parts.length
        ? [`  copy ${printable(storeId)}: ${parts.join("; ")}`]
        : [];
    }),
    ...copiesSkipped.map(({ storeId, reason }) =>
      reason === "source-gone"
        ? `  copy ${printable(storeId)}: not brought back, because the table it was taken from is gone (source-gone)`
        : `  copy ${printable(storeId)}: left as it is (${printable(reason)})`,
    ),
  ];
}

/** DG-594: the row dump's part of a report, by document ID only. */
function tableRowsWords(t) {
  // The same restore again would meet the same answer.
  const next =
    t.code === ANSWER_CLASH.code
      ? `${ANSWER_CLASH.reason}.`
      : "Run the same restore again.";
  return [
    `Table rows from ${printable(t.dump)} (${t.sha256})${t.result === "failed" ? `: failed (${t.code}); the documents above are written, no row is. ${next}` : ":"}`,
    ...t.tables.map((table) => {
      const result =
        table.result ?? (table.inDump && table.rows ? "planned" : "no-rows");
      const extra = [
        table.reason,
        table.documentId ? `now ${table.documentId}` : null,
      ]
        .filter(Boolean)
        .join(", ");
      return `  document ${printable(table.sourceDocumentId)}: ${TABLE_ROWS_WORDS[result](table.rows)}${extra ? ` (${extra})` : ""}`;
    }),
    ...copyWords(t),
    // DG-615: an erased row the dump still held is erased again.
    ...(t.reErased
      ? [
          `  ${t.reErased} erased ${t.reErased === 1 ? "row" : "rows"} erased again from their receipts`,
        ]
      : []),
    // DG-592: only in a dump an older release took while a file came in.
    ...(t.importsLeftOut
      ? [
          `  ${t.importsLeftOut} ${t.importsLeftOut === 1 ? "table" : "tables"} of an unfinished file import left out`,
        ]
      : []),
    // DG-590: a count, never whose or which.
    ...(t.answersWithoutAuthor
      ? [
          `  ${t.answersWithoutAuthor} ${t.answersWithoutAuthor === 1 ? "answer" : "answers"} ${t.result ? "came" : "will come"} back without a known author`,
        ]
      : []),
  ];
}

/**
 * The terminal report of a restore test: the preview it made, when it came so
 * far, and the line the alert reads.
 */
export function formatRestoreTest({ test, report }, options) {
  const failed = test.outcome === "failed";
  return [
    ...(report ? [formatRestoreReport(report, options)] : []),
    test.kind === "database"
      ? `Recorded: the database restore test ${test.outcome}.`
      : `Restore test ${test.outcome}${test.code ? ` (${test.code})` : ""}: ${
          test.counts
            ? `${test.counts.restorable} documents can be restored, ${test.counts.heldBack} are held back by this server, ${test.counts.unusable} are unusable in the backup. `
            : ""
        }No content was written${test.recorded ? "; the result is recorded" : ""}.`,
    ...(failed && !test.recorded
      ? [
          "The result could not be recorded: only this line says that the test failed.",
        ]
      : []),
    restoreTestLine(test),
  ].join("\n");
}

/** What a restore reads of the backup before it opens the database. */
async function readRestoreRequest(args, cwd) {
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
  return {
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
    ...(args.skipReviewHistory ? { skipReviewHistory: true } : {}),
  };
}

const COUNTER = /^\d{1,19}$/;
const dumpUnusable = () =>
  new RestoreCliError(
    "table-rows-dump-invalid",
    "The row dump is damaged or unreadable; nothing was written.",
  );

/**
 * DG-594: the row dump of --table-rows, read and verified whole (digest,
 * counts, order) before the database is opened. A regular file named as the
 * nightly job names it, never a symlink, of the backup's own installation.
 * Answers its name, hash and, per table document, its store's rows: the
 * table's own, else (a table that is only in Public) those of the copy shown
 * there. DG-593: the dump also holds the copies other documents show; they
 * belong to no table of the restore. And the answers nobody can be named for
 * (DG-590: the row names the form, and the dump has no entry for it); only a
 * table's own store has answers, never a copy. Only a preview asks about them,
 * so with `apply` they are not collected.
 */
export async function readTableRowsDump(
  path,
  { cwd, tenantId, apply = false },
) {
  const file = resolve(cwd, path);
  const name = basename(file);
  let info;
  try {
    info = await lstat(file);
  } catch {
    throw dumpUnusable();
  }
  if (!info.isFile() || !DUMP_FILE.test(name))
    throw new RestoreCliError(
      "table-rows-dump-invalid",
      "--table-rows must name a row dump file (table-rows-<YYYY-MM-DD>.dump), not a link or a folder.",
    );
  const stores = new Map();
  const documentOf = new Map();
  const withoutAuthor = new Map();
  let header;
  try {
    ({ header } = await readDumpLines(dumpFileLines(file), (o) => {
      // Entries follow the rows in a dump.
      if (
        !apply &&
        o.t === "row" &&
        documentOf.has(o.storeId) &&
        o.viaForm &&
        o.viaForm === o.createdBy
      )
        withoutAuthor.set(`${o.storeId}|${o.id}`, {
          store_id: o.storeId,
          row_id: o.id,
          document_id: documentOf.get(o.storeId),
        });
      if (o.t === "answer") withoutAuthor.delete(`${o.storeId}|${o.rowId}`);
      if (o.t !== "store") return;
      // DG-592: an unfinished import in a dump of an older release.
      if (isWaitingStore(o)) return;
      const kind = o.kind ?? "table";
      const owner = o.documentId ?? o.shownIn;
      if (
        typeof owner !== "string" ||
        typeof o.id !== "string" ||
        !COUNTER.test(o.rowCount ?? "") ||
        !COUNTER.test(o.changeSeq ?? "")
      )
        throw dumpUnusable();
      if (kind === "table") documentOf.set(o.id, owner);
      if (kind === "table" || (kind === "copy" && !stores.has(owner)))
        stores.set(owner, {
          storeId: o.id,
          rows: o.rowCount,
          changes: o.changeSeq,
        });
    }));
  } catch (error) {
    if (error instanceof RestoreCliError) throw error;
    throw dumpUnusable();
  }
  if (header.tenantId !== tenantId)
    throw new RestoreCliError(
      "table-rows-dump-tenant-mismatch",
      "The row dump belongs to another installation than the backup.",
    );
  return {
    file,
    name,
    sha256: await hashFile(file),
    stores,
    withoutAuthor: [...withoutAuthor.values()],
  };
}

/**
 * The row dump's part of a preview: what the dump holds for each table and,
 * when there are any, how many answers will come back without a known author.
 * No row is written in a preview, so these are counted from the dump, for the
 * tables that come back under their own ID, less what the database already
 * says will not stay or not come.
 */
async function previewTableRows(report, dump, { store, tenantId }) {
  const plan = tableRowsPlan(dump, report.items);
  const own = new Set(
    report.items
      .filter(
        (i) =>
          i.kind === "table" &&
          ["create", "append", "skip-identical"].includes(i.action) &&
          i.targetDocumentId === i.sourceDocumentId,
      )
      .map((i) => i.sourceDocumentId),
  );
  const answers = dump.withoutAuthor.filter((a) => own.has(a.document_id));
  const answersWithoutAuthor = answers.length
    ? await store.transaction((tx) =>
        countWithoutAuthorAhead(tx, answers, tenantId),
      )
    : 0;
  return { ...plan, ...(answersWithoutAuthor ? { answersWithoutAuthor } : {}) };
}

/** What the row dump holds for each selected table, as a preview shows it. */
function tableRowsPlan(dump, items) {
  return {
    dump: dump.name,
    sha256: dump.sha256,
    tables: items
      .filter((i) => i.kind === "table")
      .map((i) => {
        const store = dump.stores.get(i.sourceDocumentId);
        return {
          sourceDocumentId: i.sourceDocumentId,
          rows: store ? Number(store.rows) : 0,
          changes: store ? Number(store.changes) : 0,
          inDump: Boolean(store),
        };
      }),
  };
}

/**
 * After the documents are written: the rows of every restored table that
 * kept its ID, in one transaction that never overwrites. A table restored
 * as a new document (its old one is in the Trash, with its rows) and one
 * not written are named with their reason. A failure here leaves the
 * documents restored and writes no row; the run then ends failed and can be
 * run again.
 */
async function restoreTableRows(report, dump, { store, tenantId }) {
  const plan = tableRowsPlan(dump, report.items);
  const byId = new Map(report.items.map((i) => [i.sourceDocumentId, i]));
  const ids = new Set();
  for (const table of plan.tables) {
    const item = byId.get(table.sourceDocumentId);
    const written =
      ["created", "appended"].includes(item.result) ||
      item.action === "skip-identical";
    const now = item.documentId ?? item.targetDocumentId ?? null;
    if (!written || now === null) table.result = "not-written";
    else if (now !== table.sourceDocumentId) {
      table.documentId = now;
      table.result = "new-document";
    } else if (!table.inDump) table.result = "no-rows";
    else ids.add(now);
  }
  let applied = null;
  if (ids.size)
    try {
      applied = await store.transaction(async (tx) => {
        tx.write();
        return applyTableRowsDump(tx, {
          lines: dumpFileLines(dump.file),
          tenantId,
          documentIds: ids,
        });
      });
    } catch (thrown) {
      // The store answers its own code for an error it does not know, with
      // the restore's refusal as the cause.
      const error = thrown?.cause instanceof CliError ? thrown.cause : thrown;
      for (const table of plan.tables)
        if (ids.has(table.sourceDocumentId)) table.result = "failed";
      return {
        ...plan,
        result: "failed",
        code:
          typeof error?.code === "string" ? error.code : "table-rows-failed",
      };
    }
  const outcome = new Map(
    (applied?.documents ?? []).map((d) => [d.storeId, d]),
  );
  const main = new Set();
  for (const table of plan.tables) {
    if (!ids.has(table.sourceDocumentId)) continue;
    const { storeId } = dump.stores.get(table.sourceDocumentId);
    main.add(storeId);
    const d = outcome.get(storeId);
    if (d && !d.reason) {
      table.result = "restored";
      table.rows = d.rows;
    } else {
      table.result = "skipped";
      table.reason = d?.reason ?? "document-missing";
    }
  }
  return {
    ...plan,
    result: "applied",
    restored: applied?.restored ?? {
      stores: 0,
      rows: 0,
      links: 0,
      changes: 0,
      answers: 0,
    },
    // DG-615: rows erased after the dump was taken, erased again.
    reErased: applied?.reErased ?? 0,
    ...(applied?.importsLeftOut
      ? { importsLeftOut: applied.importsLeftOut }
      : {}),
    ...(applied?.answersWithoutAuthor
      ? { answersWithoutAuthor: applied.answersWithoutAuthor }
      : {}),
    // DG-593: the published copies that came back, with the rows left out of
    // each, and those that did not.
    copies: applied?.copies ?? [],
    copiesSkipped: (applied?.skipped ?? []).filter(
      (s) => s.reason === "source-gone" || !main.has(s.storeId),
    ),
  };
}

/** Opens the database, proves the operator's fresh session and runs `work`. */
async function withOperator({ args, config, cwd, deps, now }, work) {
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
    const settings = {
      store,
      tenantId: identityConfig.tenantId,
      ...(deps.administratorEvidence
        ? { administratorEvidence: deps.administratorEvidence }
        : {}),
    };
    // DG-593: a table's cells follow the older text, as in the server (composition.mjs).
    configureTableGraph(config.tableLimits);
    const { applyDefinition } = createTableRowServices({
      ...settings,
      tableLimits: config.tableLimits,
    });
    const restores = (deps.createRestoreServices ?? createRestoreServices)({
      ...settings,
      applyTableDefinition: applyDefinition,
    });
    return await work(
      restores,
      {
        actor,
        requestId: `restore-${randomUUID()}`,
      },
      { store, tenantId: identityConfig.tenantId },
    );
  } finally {
    await store.close();
  }
}

/**
 * One restore test of a backup commit. `failure` is an error that already
 * ended it (the restore job could not fetch the commit). A test that failed
 * says so even when it cannot be recorded; one that passed counts only once
 * it is recorded.
 */
async function runRestoreTest(operator, { commit, failure = null }) {
  const { args, cwd } = operator;
  const failed = (error) => {
    const code = restoreTestFailure(error);
    if (code === null) throw error;
    return { outcome: "failed", code };
  };
  let request = null,
    report = null,
    ended = failure === null ? null : failed(failure);
  if (ended === null)
    try {
      request = await readRestoreRequest(args, cwd);
    } catch (error) {
      ended = failed(error);
    }
  let recorded = false;
  try {
    await withOperator(operator, async (restores, who) => {
      if (ended === null)
        try {
          report = await restores.preview({ ...request, ...who });
          ended = restoreTestOutcome(report);
        } catch (error) {
          ended = failed(error);
        }
      await restores.recordTest({
        ...who,
        test: {
          kind: "documents",
          ...ended,
          ...(commit ? { commit } : {}),
          ...(request ? { manifestHash: request.backup.manifestHash } : {}),
        },
      });
      recorded = true;
    });
  } catch (error) {
    if (!recorded && ended?.outcome !== "failed") throw error;
  }
  return { test: { kind: "documents", ...ended, recorded }, report };
}

/** Returns the report of a preview or a restore, or `{test, report}` of a restore test. */
export async function runRestoreCli({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
  now = () => Date.now(),
  commit = null,
  failure = null,
}) {
  const args = parseRestoreArgs(argv);
  const config = loadRestoreEnvironment(env);
  const operator = { args, config, cwd, deps, now };
  if (args.recordDatabaseTest !== null) {
    const test = { kind: "database", outcome: args.recordDatabaseTest };
    await withOperator(operator, (restores, who) =>
      restores.recordTest({ ...who, test }),
    );
    return { test: { ...test, recorded: true }, report: null };
  }
  if (args.test) return runRestoreTest(operator, { commit, failure });
  const request = await readRestoreRequest(args, cwd);
  // DG-594: a table's definition comes back with its rows, or empty only
  // when the operator says so.
  const tables = request.backup.items.some((i) => i.entry?.kind === "table");
  if (tables && args.tableRows === null && !args.withoutTableRows)
    throw new RestoreCliError(
      "table-rows-required",
      "The selection holds tables. Name the nightly row dump with --table-rows <dump> so their rows come back too (docs/managed-runbooks.md, 8c), or pass --without-table-rows to restore the tables empty.",
    );
  if (!tables && args.tableRows !== null)
    throw new RestoreCliError(
      "table-rows-unused",
      "The selection holds no table, so a row dump has nothing to restore. Leave out --table-rows.",
    );
  const dump =
    tables && args.tableRows !== null
      ? await readTableRowsDump(args.tableRows, {
          cwd,
          tenantId: request.backup.tenantId,
          apply: args.apply,
        })
      : null;
  return withOperator(operator, async (restores, who, database) => {
    if (!args.apply) {
      const report = await restores.preview({ ...request, ...who });
      return dump
        ? {
            ...report,
            tableRows: await previewTableRows(report, dump, database),
          }
        : report;
    }
    const report = await restores.apply({
      ...request,
      ...who,
      expectedPlanDigest: args.expectPlan,
    });
    return dump
      ? { ...report, tableRows: await restoreTableRows(report, dump, database) }
      : report;
  });
}

/** Whether the run ends in a failure: a failed test, or an item a restore could not write. */
export const restoreFailed = (result) =>
  result.test
    ? result.test.outcome === "failed"
    : result.items.some((item) => item.result === "failed") ||
      result.tableRows?.result === "failed";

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
    console.log(
      json
        ? terminalJson(report)
        : report.test
          ? formatRestoreTest(report)
          : formatRestoreReport(report),
    );
    if (restoreFailed(report)) process.exitCode = 1;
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
