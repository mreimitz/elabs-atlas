import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readFile, realpath, stat } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { pathToFileURL } from "node:url";
import { createPostgresStore } from "../server/managed/postgres.mjs";
import {
  createImportServices,
  IMPORT_LIMITS,
  validHistoryPath,
} from "../server/managed/import-services.mjs";
import {
  GitHistoryError,
  gitHistoryEnv,
  readFileHistory,
} from "../server/managed/git-history.mjs";
import { OPERATOR_EXPORT_MANIFEST_NAME } from "../server/managed/operator-export-services.mjs";
import { createEntraIdentity } from "../server/managed/identity.mjs";
import { validateIdentityConfig } from "../server/managed/identity-config.mjs";

/**
 * Operator CLI for the B7 import service. Preview is the default; writing needs
 * --apply together with the reviewed preview's --expect-plan digest. It reads only
 * the named files, never writes local files, and refuses to run without explicit
 * database and identity configuration. --root is mandatory: import keys and kinds
 * are root-relative, so they must not depend on the working directory.
 *
 * When --root holds an operator export's manifest, the named files it lists keep
 * what they were to each other there (DG-572): a chart that belonged to a document
 * is imported with it, and files that name each other name the imported copies.
 *
 *   node scripts/import-managed.mjs --folder <uuid> --actor <subject uuid> \
 *     --root <dir> [--git-commit <sha>] [--include-history] [--json] <file...>
 *   node scripts/import-managed.mjs ... --apply --expect-plan <sha256:...> ...
 *
 * --include-history imports each file's past versions as successive revisions,
 * oldest first, ending with the current bytes. When --root holds an operator
 * export manifest with history (manifest version 2), the exported revisions are
 * the source; otherwise each file's committed Git history is. Git runs through
 * execFile with an argument array (never a shell), a scrubbed environment and
 * fixed format strings; only blob bytes are read, never the work tree.
 */
export class ImportCliError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const USAGE =
  "Usage: node scripts/import-managed.mjs --folder <uuid> --actor <uuid> --root <dir> [--git-commit <sha>] [--include-history] [--apply --expect-plan <digest>] [--json] <file...>";

export function parseImportArgs(argv) {
  const out = {
    folderId: null,
    actorId: null,
    root: null,
    gitCommit: null,
    expectPlan: null,
    ownerMap: null,
    apply: false,
    json: false,
    includeHistory: false,
    paths: [],
  };
  const valued = {
    "--folder": "folderId",
    "--actor": "actorId",
    "--root": "root",
    "--git-commit": "gitCommit",
    "--expect-plan": "expectPlan",
    "--owner-map": "ownerMap",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      out.paths.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "--apply") out.apply = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--include-history") out.includeHistory = true;
    else if (Object.hasOwn(valued, arg)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--"))
        throw new ImportCliError("usage", `${arg} needs a value. ${USAGE}`);
      if (out[valued[arg]] !== null)
        throw new ImportCliError("usage", `${arg} was given twice.`);
      out[valued[arg]] = value;
    } else if (arg.startsWith("--"))
      throw new ImportCliError("usage", `Unknown option ${arg}. ${USAGE}`);
    else out.paths.push(arg);
  }
  if (!uuid.test(out.folderId ?? "") || !uuid.test(out.actorId ?? ""))
    throw new ImportCliError(
      "usage",
      `--folder and --actor must be lowercase UUIDs. ${USAGE}`,
    );
  if (out.root === null)
    throw new ImportCliError(
      "usage",
      `--root is required; import keys are relative to it. ${USAGE}`,
    );
  if (!out.paths.length)
    throw new ImportCliError("usage", `Name at least one file. ${USAGE}`);
  if (out.expectPlan !== null && !out.apply)
    throw new ImportCliError("usage", "--expect-plan requires --apply.");
  if (out.apply && out.expectPlan === null)
    throw new ImportCliError(
      "usage",
      "--apply requires --expect-plan <digest> from a reviewed preview.",
    );
  if (out.expectPlan !== null && !/^sha256:[a-f0-9]{64}$/.test(out.expectPlan))
    throw new ImportCliError("usage", "--expect-plan must be a plan digest.");
  return out;
}

/** Explicit configuration only: no PG* defaults, no ambient identity, no simulated actor. */
export function loadImportEnvironment(env) {
  const connectionString = env.ATLAS_IMPORT_DATABASE_URL;
  if (!connectionString)
    throw new ImportCliError(
      "database-config-required",
      "Set ATLAS_IMPORT_DATABASE_URL to the managed database. The import never falls back to defaults.",
    );
  const tls = env.ATLAS_IMPORT_DATABASE_TLS ?? "verify";
  if (!["verify", "disable"].includes(tls))
    throw new ImportCliError(
      "database-config-required",
      "ATLAS_IMPORT_DATABASE_TLS must be verify or disable.",
    );
  const identityConfigPath = env.ATLAS_IMPORT_IDENTITY_CONFIG,
    clientSecret = env.ATLAS_IMPORT_CLIENT_SECRET,
    sessionToken = env.ATLAS_IMPORT_SESSION_TOKEN;
  if (!identityConfigPath || !clientSecret || !sessionToken)
    throw new ImportCliError(
      "identity-required",
      "Set ATLAS_IMPORT_IDENTITY_CONFIG, ATLAS_IMPORT_CLIENT_SECRET and ATLAS_IMPORT_SESSION_TOKEN. The operator must hold a signed-in managed session; the import never invents an identity.",
    );
  return Object.freeze({
    connectionString,
    caPath: env.ATLAS_IMPORT_DATABASE_CA || null,
    tls,
    identityConfigPath,
    clientSecret,
    sessionToken,
  });
}

/** Resolves named regular files inside root; symlinks cannot escape it. */
export async function resolveImportPaths(root, paths, cwd = process.cwd()) {
  if (typeof root !== "string" || !root)
    throw new ImportCliError("usage", "--root is required.");
  const rootReal = await realpath(resolve(cwd, root)).catch(() => {
    throw new ImportCliError("path-invalid", "Cannot read the import root.");
  });
  const seen = new Set(),
    out = [];
  for (const p of paths) {
    const absolute = await realpath(resolve(cwd, p)).catch(() => {
      throw new ImportCliError("path-invalid", `Cannot read ${p}.`);
    });
    const rel = relative(rootReal, absolute);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
      throw new ImportCliError(
        "path-invalid",
        `${p} is outside the import root.`,
      );
    if (!(await stat(absolute)).isFile())
      throw new ImportCliError("path-invalid", `${p} is not a regular file.`);
    const posix = rel.split(sep).join("/");
    if (seen.has(posix))
      throw new ImportCliError("path-invalid", `${p} was named twice.`);
    seen.add(posix);
    out.push({ absolute, path: posix, display: p });
  }
  return out;
}

/** Checks the size before reading and never reads more than limit + 1 bytes. */
export async function readBoundedFile(
  absolute,
  display,
  limit = IMPORT_LIMITS.maxItemBytes,
  flags = "r",
) {
  const handle = await open(absolute, flags);
  try {
    const info = await handle.stat();
    if (!info.isFile())
      throw new ImportCliError(
        "path-invalid",
        `${display} is not a regular file.`,
      );
    if (info.size > limit)
      throw new ImportCliError(
        "file-too-large",
        `${display} exceeds ${limit} bytes.`,
      );
    const buffer = Buffer.alloc(limit + 1);
    let total = 0;
    for (;;) {
      const { bytesRead } = await handle.read(
        buffer,
        total,
        buffer.length - total,
        null,
      );
      if (!bytesRead) break;
      total += bytesRead;
      if (total > limit)
        throw new ImportCliError(
          "file-too-large",
          `${display} exceeds ${limit} bytes.`,
        );
    }
    return new Uint8Array(buffer.subarray(0, total));
  } finally {
    await handle.close();
  }
}

/**
 * Runs git with an argument array through execFile: no shell, a scrubbed
 * environment, a bounded output buffer and a timeout. A missing git binary is
 * an operator error; any other failure is reported to the caller as a code.
 */
export function createGitRunner({ env = process.env, timeoutMs = 60000 } = {}) {
  return (args, { cwd, maxBytes, ceiling }) =>
    new Promise((done, fail) => {
      execFile(
        "git",
        args,
        {
          cwd,
          env: gitHistoryEnv(env, ceiling),
          encoding: "buffer",
          maxBuffer: maxBytes,
          timeout: timeoutMs,
          shell: false,
          windowsHide: true,
        },
        (error, stdout) => {
          if (!error) return done({ code: 0, stdout });
          if (error.code === "ENOENT")
            return fail(
              new ImportCliError(
                "git-unavailable",
                "--include-history needs the git command, which was not found.",
              ),
            );
          if (error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
            return done({ code: 1, stdout: Buffer.alloc(0), overflow: true });
          done({
            code: typeof error.code === "number" ? error.code : 1,
            stdout: Buffer.alloc(0),
          });
        },
      );
    });
}

/**
 * Filesystem questions the Git reader may ask: a real path, and whether a
 * repository file is absent, an empty regular file or anything else. Neither
 * follows a symlink at the final component of `entry`.
 */
export function createGitProbe() {
  return {
    realpath: (path) => realpath(path).catch(() => null),
    async entry(path) {
      try {
        const info = await lstat(path);
        return info.isFile() && info.size === 0 ? "empty" : "present";
      } catch (error) {
        return error?.code === "ENOENT" || error?.code === "ENOTDIR"
          ? "absent"
          : "present";
      }
    },
  };
}

const HISTORY_MANIFEST_MAX_BYTES = 16 * 1024 * 1024;
const SHA256 = /^sha256:[a-f0-9]{64}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const manifestInvalid = () =>
  new ImportCliError(
    "history-manifest-invalid",
    `${OPERATOR_EXPORT_MANIFEST_NAME} under --root is not a valid history export manifest.`,
  );
const exportManifestInvalid = () =>
  new ImportCliError(
    "export-manifest-invalid",
    `${OPERATOR_EXPORT_MANIFEST_NAME} under --root is not a valid export manifest.`,
  );

/**
 * Reads an operator export manifest at the top of --root, if there is one.
 * It must be a regular file (never a symlink) and a manifest of version 1 (no
 * history) or 2 (with history); anything else with that name is refused rather
 * than ignored. Returns null when there is no manifest, otherwise each file's
 * document, owner and title there, and with history its `revisions`.
 */
export async function readExportManifest(rootReal) {
  const path = join(rootReal, OPERATOR_EXPORT_MANIFEST_NAME);
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw exportManifestInvalid();
  }
  if (!info.isFile()) throw exportManifestInvalid();
  let manifest;
  try {
    const bytes = await readBoundedFile(
      path,
      OPERATOR_EXPORT_MANIFEST_NAME,
      HISTORY_MANIFEST_MAX_BYTES,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    manifest = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
  } catch {
    throw exportManifestInvalid();
  }
  const isUuid = (v) => typeof v === "string" && uuid.test(v);
  const history = manifest?.scope?.history === "exported";
  if (
    !manifest ||
    manifest.manifestVersion !== (history ? 2 : 1) ||
    !isUuid(manifest.exportId) ||
    !Array.isArray(manifest.items)
  )
    throw exportManifestInvalid();
  const byPath = new Map(),
    documentIds = new Set();
  for (const item of manifest.items) {
    if (
      !item ||
      !validHistoryPath(item.path) ||
      !isUuid(item.documentId) ||
      !(item.parentDocumentId === undefined || isUuid(item.parentDocumentId)) ||
      !(item.title === undefined || typeof item.title === "string") ||
      (history && !Array.isArray(item.revisions)) ||
      byPath.has(item.path) ||
      documentIds.has(item.documentId)
    )
      throw exportManifestInvalid();
    documentIds.add(item.documentId);
    const prefix = `history/${item.documentId}/`;
    // Each revision ID and file may appear once per item: a repeated one
    // would replay the same bytes or a forged ID into the imported chain.
    const ids = new Set(),
      files = new Set();
    for (const [index, r] of (history ? item.revisions : []).entries()) {
      if (
        !r ||
        r.index !== index ||
        ids.has(r.revisionId) ||
        files.has(r.path) ||
        !isUuid(r.revisionId) ||
        !isUuid(r.actorId) ||
        !(r.parentRevisionId === null || isUuid(r.parentRevisionId)) ||
        typeof r.createdAt !== "string" ||
        !ISO_TIME.test(r.createdAt) ||
        typeof r.contentHash !== "string" ||
        !SHA256.test(r.contentHash) ||
        !Number.isSafeInteger(r.byteLength) ||
        r.byteLength < 0 ||
        !validHistoryPath(r.path) ||
        !r.path.startsWith(prefix)
      )
        throw exportManifestInvalid();
      ids.add(r.revisionId);
      files.add(r.path);
    }
    byPath.set(item.path, {
      documentId: item.documentId,
      parentDocumentId: item.parentDocumentId ?? null,
      title: item.title ?? null,
      revisions: history ? item.revisions : null,
    });
  }
  return { exportId: manifest.exportId, history, byPath };
}
/** The manifest under --root as the source of past versions: one without history is refused. */
export async function readHistoryManifest(rootReal) {
  let manifest;
  try {
    manifest = await readExportManifest(rootReal);
  } catch {
    throw manifestInvalid();
  }
  if (manifest && !manifest.history) throw manifestInvalid();
  return manifest;
}

const sha256Of = (bytes) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

/** Exported revisions of one file, oldest first, each verified against the manifest. */
async function exportedHistory(rootReal, manifest, file, budget) {
  const entry = manifest.byPath.get(file.path);
  if (!entry)
    return { source: "atlas-export", status: "not-in-export", versions: [] };
  const versions = [];
  for (const r of entry.revisions) {
    const provenance = {
      source: "atlas-export",
      exportId: manifest.exportId,
      documentId: entry.documentId,
      revisionId: r.revisionId,
      actorId: r.actorId,
      createdAt: r.createdAt,
      originalPath: file.path,
    };
    if (r.byteLength > IMPORT_LIMITS.maxItemBytes) {
      versions.push({ provenance, unavailable: "too-large" });
      continue;
    }
    if (r.byteLength > budget.bytes)
      throw new ImportCliError(
        "capacity-exceeded",
        `History exceeds the ${IMPORT_LIMITS.maxTotalBytes}-byte run limit.`,
      );
    let bytes;
    try {
      // The revision file must be a regular file reached without any
      // symlink: its real path is the joined path itself. A FIFO, device or
      // directory is refused before it is opened, and the non-blocking,
      // no-follow open cannot hang or follow a swapped-in link.
      const joined = join(rootReal, ...r.path.split("/"));
      const real = await realpath(joined);
      const rel = relative(rootReal, real);
      if (
        real !== joined ||
        !rel ||
        rel.startsWith(`..${sep}`) ||
        rel === ".." ||
        isAbsolute(rel)
      )
        throw new Error("outside");
      if (!(await lstat(joined)).isFile()) throw new Error("not-a-file");
      bytes = await readBoundedFile(
        joined,
        r.path,
        IMPORT_LIMITS.maxItemBytes,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
    } catch {
      versions.push({ provenance, unavailable: "unreadable" });
      continue;
    }
    if (
      bytes.byteLength !== r.byteLength ||
      sha256Of(bytes) !== r.contentHash
    ) {
      versions.push({ provenance, unavailable: "hash-mismatch" });
      continue;
    }
    budget.bytes -= bytes.byteLength;
    versions.push({ provenance, bytes });
  }
  return { source: "atlas-export", status: "read", versions };
}

/** Builds the per-item history input for every named file. */
export async function collectHistory({
  root,
  files,
  items,
  runGit,
  cwd,
  probe = createGitProbe(),
}) {
  const rootReal = await realpath(resolve(cwd, root));
  const manifest = await readHistoryManifest(rootReal);
  const budget = {
    bytes:
      IMPORT_LIMITS.maxTotalBytes -
      items.reduce((n, i) => n + i.bytes.byteLength, 0),
  };
  const out = [];
  for (const file of files) {
    if (manifest) {
      out.push(await exportedHistory(rootReal, manifest, file, budget));
      continue;
    }
    try {
      out.push(
        await readFileHistory({
          runGit,
          rootReal,
          fileDir: dirname(file.absolute),
          basename: basename(file.absolute),
          budget,
          probe,
        }),
      );
    } catch (error) {
      if (
        error instanceof GitHistoryError &&
        error.code === "capacity-exceeded"
      )
        throw new ImportCliError(
          "capacity-exceeded",
          `History exceeds the ${IMPORT_LIMITS.maxTotalBytes}-byte run limit; import fewer files at a time.`,
        );
      throw error;
    }
  }
  return out;
}

// Author names, addresses and paths are data: control characters are shown escaped.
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

/**
 * JSON for the terminal: JSON.stringify already escapes C0 controls; C1
 * controls (0x9B is a terminal CSI), line separators and bidi controls are
 * escaped too. The result is equivalent JSON.
 */
export function terminalJson(value) {
  return JSON.stringify(value, null, 2).replace(
    /[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (ch) => `\\u${ch.codePointAt(0).toString(16).padStart(4, "0")}`,
  );
}

function historyLines(history) {
  const lines = [
    `    history: ${history.source}, ${history.status}, ${history.importedVersions} imported, ${history.skippedVersions} not imported`,
  ];
  for (const v of history.versions) {
    const p = v.provenance,
      origin =
        p.source === "git"
          ? `${p.commit.slice(0, 12)} ${p.authoredAt} ${printable(p.authorName)} <${printable(p.authorEmail)}>`
          : p.source === "atlas-export"
            ? `${p.revisionId} ${p.createdAt}`
            : "current file";
    lines.push(
      `      ${v.index} ${v.action}${v.reason ? ` (${v.reason})` : ""}  ${origin}${p.originalPath ? `  ${printable(p.originalPath)}` : ""}${v.contentHash ? `  ${v.contentHash}` : ""}`,
    );
  }
  return lines;
}

// DG-572: what the operator can do about a file that belongs with others.
const REASON_TEXT = {
  "parent-missing":
    "This chart belongs to a document of the export. Name that document's file too.",
  "parent-not-imported":
    "The document this chart belongs to cannot be imported, so the chart is not either.",
  "parent-already-imported":
    "The document this chart belongs to was imported before. A chart is imported together with its document.",
  "owner-follows-parent":
    "This chart has the owner of its document. Name an owner for the document only.",
  "history-of-linked-files":
    "These files name each other, so their past versions cannot be imported. Import them without --include-history.",
};
export function formatReport(report) {
  const lines = [
    `Atlas import ${report.mode} for folder ${report.folderId}`,
    `Plan digest: ${report.planDigest}`,
  ];
  for (const item of report.items) {
    const outcome = item.result ? ` -> ${item.result}` : "";
    const detail = [
      item.disposition,
      item.reason,
      item.valid === false ? `${item.diagnosticCount} diagnostics` : null,
      item.code,
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(
      `  ${item.action}${outcome}  ${item.sourcePath ?? "(invalid path)"}${item.title ? `  "${item.title}"` : ""}${detail ? `  (${detail})` : ""}`,
    );
    if (item.belongsTo) lines.push(`    Belongs to ${item.belongsTo}.`);
    if (item.linkedFiles?.length)
      lines.push(
        `    Names the imported copy of: ${item.linkedFiles.join(", ")}`,
      );
    if (Object.hasOwn(REASON_TEXT, item.reason ?? ""))
      lines.push(`    ${REASON_TEXT[item.reason]}`);
    if (item.history) {
      lines.push(...historyLines(item.history));
      // Imported past versions of a shared document are shared with it.
      if (item.disposition === "shared" && item.history.importedVersions > 0)
        lines.push(
          "    Past versions will be readable by everyone who can read this document.",
        );
    }
  }
  lines.push(
    `Summary: ${JSON.stringify(report.results ?? report.summary)}`,
    report.includeHistory
      ? "History: past versions are imported as successive revisions, oldest first, ending with the current file. Versions marked 'skip' are not imported, for the reason shown."
      : "History: not imported. Only current file bytes are imported; rerun with --include-history to import past versions.",
    "Permissions: not imported. Nothing was published.",
  );
  if (report.mode === "preview")
    lines.push(
      `Nothing was written. To apply exactly this plan, rerun with --apply --expect-plan ${report.planDigest}`,
    );
  return lines.join("\n");
}

export async function runImportCli({
  argv,
  env,
  cwd = process.cwd(),
  deps = {},
}) {
  const args = parseImportArgs(argv);
  const config = loadImportEnvironment(env);
  if (args.ownerMap !== null)
    throw new ImportCliError(
      "owner-mapping-unavailable",
      "Owner mapping needs managed directory composition, which this CLI does not have yet. Import as the operator, or use the import service with folder services.",
    );
  const files = await resolveImportPaths(args.root, args.paths, cwd);
  const exported = await readExportManifest(
    await realpath(resolve(cwd, args.root)),
  );
  const items = [];
  for (const f of files) {
    const known = exported?.byPath.get(f.path);
    items.push({
      path: f.path,
      bytes: await readBoundedFile(f.absolute, f.display),
      ...(known
        ? {
            exported: {
              documentId: known.documentId,
              parentDocumentId: known.parentDocumentId,
              title: known.title,
            },
          }
        : {}),
    });
  }
  if (args.includeHistory) {
    const histories = await collectHistory({
      root: args.root,
      files,
      items,
      runGit: deps.runGit ?? createGitRunner({ env }),
      cwd,
    });
    histories.forEach((history, i) => {
      items[i].history = history;
    });
  }
  let identityInput;
  try {
    identityInput = JSON.parse(
      await readFile(resolve(cwd, config.identityConfigPath), "utf8"),
    );
  } catch {
    throw new ImportCliError(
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
      throw new ImportCliError(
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
      throw new ImportCliError(
        "actor-mismatch",
        "The signed-in session does not belong to --actor.",
      );
    const imports = (deps.createImportServices ?? createImportServices)({
      store,
      tenantId: identityConfig.tenantId,
    });
    const request = {
      actor,
      folderId: args.folderId,
      items,
      ...(args.gitCommit ? { gitCommit: args.gitCommit } : {}),
      ...(args.includeHistory ? { includeHistory: true } : {}),
      requestId: `import-${randomUUID()}`,
    };
    return args.apply
      ? await imports.apply({
          ...request,
          ...(args.expectPlan ? { expectedPlanDigest: args.expectPlan } : {}),
        })
      : await imports.preview(request);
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
    const report = await runImportCli({
      argv: process.argv.slice(2),
      env: process.env,
    });
    console.log(json ? terminalJson(report) : formatReport(report));
    if (report.items.some((i) => i.result === "failed")) process.exitCode = 1;
  } catch (error) {
    // Codes and fixed messages only: never echo connection strings, tokens or YAML.
    const code = typeof error?.code === "string" ? error.code : "import-failed";
    const message =
      error instanceof ImportCliError
        ? error.message
        : `Import failed (${code}).`;
    if (json) console.error(JSON.stringify({ import: "failed", code }));
    else console.error(message);
    process.exitCode = code === "usage" ? 2 : 1;
  }
}
