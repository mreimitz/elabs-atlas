import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// The managed runtime must never reach the localhost-only Vite middleware or its
// filesystem services (.claude/CLAUDE.md, .claude/rules/managed-server.md). Import
// specifiers are resolved to repository paths so a renamed relative path cannot
// slip past a string match.
const root = normalize(join(dirname(fileURLToPath(import.meta.url)), "../.."));
const managedRoot = join(root, "server/managed");

// DG-113 removed the local workspace, component and checker modules (`workspace-fs`,
// `components-fs`, `component-lifecycle`, `spec-bridge`) and `server/mcp/`; what is left on disk
// serves the dev server, the build and the tests, never the production runtime.
const LOCAL_ONLY = [
  "server/viewer-plugin.mjs",
  // The release catalog read from disk (repository scripts and the MCP parity tests).
  "server/catalog-fs.mjs",
  // DG-347: the catalog files on disk with the pack layered over them (build and catalog reader).
  "server/pack-catalog-files.mjs",
  // DG-401 C2: the stand-in Microsoft Entra of the setup wizard's walk step (development only).
  "scripts/dev-entra-fake.mjs",
  // DG-399 D6: the stand-in single sign-on identity provider of `--sso` (development only).
  "scripts/dev-sso-fake.mjs",
];
// The test helpers, among them the spec checker the MCP parity tests compare against.
const LOCAL_ONLY_DIRS = ["scripts/tests/"];

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.(mjs|js|ts|mts)$/.test(entry.name) ? [file] : [];
  });
}

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

test("managed runtime does not import local middleware or filesystem services", () => {
  const violations = [];
  for (const file of sources(managedRoot)) {
    const text = readFileSync(file, "utf8");
    for (const [, specifier] of text.matchAll(SPECIFIER)) {
      if (!specifier.startsWith(".")) continue;
      const target = relative(root, normalize(join(dirname(file), specifier)));
      const posix = target.split("\\").join("/");
      const forbidden =
        LOCAL_ONLY.includes(posix) ||
        LOCAL_ONLY_DIRS.some((dir) => posix.startsWith(dir));
      if (forbidden) violations.push(`${relative(root, file)} -> ${posix}`);
    }
  }
  assert.deepEqual(violations, []);
});

test("the boundary list names files that exist", () => {
  for (const file of LOCAL_ONLY) {
    assert.doesNotThrow(() => readFileSync(join(root, file)), file);
  }
});

// The nightly backup reads every person's documents, private drafts included,
// with the dedicated backup database credential (owner decisions 2026-10-05).
// No person may reach it: no route, composition, MCP, identity or other server
// module imports it, and it imports no HTTP, route, MCP, identity, directory or
// policy module and no filesystem API (an injected writer stores the files).
const BACKUP_ONLY = [
  "server/managed/backup-content-details.mjs",
  "server/managed/backup-export-services.mjs",
  "server/managed/backup-review-history.mjs",
  "server/managed/backup-rows.mjs",
  "server/managed/backup-store.mjs",
];
const resolved = (file, specifier) =>
  relative(root, normalize(join(dirname(file), specifier)))
    .split("\\")
    .join("/");

test("no server or app module imports the backup-only modules", () => {
  const violations = [];
  for (const file of [
    ...sources(join(root, "server")),
    ...sources(join(root, "src")),
  ]) {
    const self = relative(root, file).split("\\").join("/");
    if (BACKUP_ONLY.includes(self)) continue;
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(SPECIFIER))
      if (
        specifier.startsWith(".") &&
        BACKUP_ONLY.includes(resolved(file, specifier))
      )
        violations.push(`${self} -> ${resolved(file, specifier)}`);
  }
  assert.deepEqual(violations, []);
});

// The Git history reader (DG-74) runs only in the operator import CLI and its
// tests. No server or app module may import it, at any depth.
const GIT_HISTORY_ONLY = "server/managed/git-history.mjs";

test("no server or app module imports the Git history reader", () => {
  const violations = [];
  for (const file of [
    ...sources(join(root, "server")),
    ...sources(join(root, "src")),
  ]) {
    const self = relative(root, file).split("\\").join("/");
    if (self === GIT_HISTORY_ONLY) continue;
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(SPECIFIER))
      if (
        specifier.startsWith(".") &&
        resolved(file, specifier) === GIT_HISTORY_ONLY
      )
        violations.push(`${self} -> ${GIT_HISTORY_ONLY}`);
  }
  assert.deepEqual(violations, []);
});

// DG-80 operator restore (supervisor decision 2026-11-24, pending owner review):
// a database-credential CLI, never an HTTP route or MCP tool. Only the CLI
// (scripts/restore-managed.mjs) and tests load the restore service, and only the
// service reads through the restore repository.
const IMPORT = "server/managed/import-services.mjs";
const RESTORE_ONLY = "server/managed/restore-services.mjs";
// What belongs to a restored document beside its text: part of the same service.
const RESTORE_DETAILS = "server/managed/restore-details.mjs";
const RESTORE_HISTORY_WRITE = "server/managed/restore-history-write.mjs";

test("no server or app module imports the operator restore service", () => {
  const violations = [];
  for (const file of [
    ...sources(join(root, "server")),
    ...sources(join(root, "src")),
  ]) {
    const self = relative(root, file).split("\\").join("/");
    if (self === RESTORE_ONLY) continue;
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(SPECIFIER))
      if (
        specifier.startsWith(".") &&
        resolved(file, specifier) === RESTORE_ONLY
      )
        violations.push(`${self} -> ${RESTORE_ONLY}`);
  }
  assert.deepEqual(violations, []);
});

test("only the operator restore service uses the restore repository", () => {
  const allowed = new Set([
    RESTORE_ONLY,
    RESTORE_DETAILS,
    RESTORE_HISTORY_WRITE,
    "server/managed/repositories/restores.mjs",
  ]);
  const violations = [];
  for (const file of [
    ...sources(join(root, "server")),
    ...sources(join(root, "src")),
  ]) {
    const self = relative(root, file).split("\\").join("/");
    if (!allowed.has(self) && readFileSync(file, "utf8").includes(".restores."))
      violations.push(self);
  }
  assert.deepEqual(violations, []);
});

// DG-572: `restoring` lets a selection pin documents without asking who may
// read them. Only the restore service, which decides that itself, may use it,
// and the import service, for the documents the same run makes (`planned`):
// the importer owns those. An import never uses `trusted`.
test("only the operator restore and import pin what they do not ask the reader for", () => {
  const callers = [
    ...sources(join(root, "server")),
    ...sources(join(root, "src")),
  ]
    .filter((file) => /\.restoring\(/.test(readFileSync(file, "utf8")))
    .map((file) => relative(root, file).split("\\").join("/"));
  assert.deepEqual(callers.sort(), [IMPORT, RESTORE_ONLY].sort());
  assert.doesNotMatch(readFileSync(join(root, IMPORT), "utf8"), /\btrusted\b/);
});

test("only the operator restore tool writes what belongs to a restored document", () => {
  const importers = (target) =>
    [...sources(join(root, "server")), ...sources(join(root, "src"))]
      .filter((file) =>
        [...readFileSync(file, "utf8").matchAll(SPECIFIER)].some(
          ([, specifier]) =>
            specifier.startsWith(".") && resolved(file, specifier) === target,
        ),
      )
      .map((file) => relative(root, file).split("\\").join("/"))
      .sort();
  assert.deepEqual(importers(RESTORE_DETAILS), [
    RESTORE_HISTORY_WRITE,
    RESTORE_ONLY,
  ]);
  assert.deepEqual(importers(RESTORE_HISTORY_WRITE), [RESTORE_ONLY]);
});

// Its writes unlock the integrity triggers of published versions and proposals
// (migration restore-history), so nothing else may reach them.
test("only the operator restore tool writes history", () => {
  const callers = [
    ...sources(join(root, "server")),
    ...sources(join(root, "src")),
  ]
    .filter((file) =>
      /\.restoreHistory\b|operator\.restore\.history|atlas\.restore_run/.test(
        readFileSync(file, "utf8"),
      ),
    )
    .map((file) => relative(root, file).split("\\").join("/"))
    .sort();
  assert.deepEqual(callers, [
    "server/managed/repositories/restore-history.mjs",
    RESTORE_HISTORY_WRITE,
  ]);
});

// DG-125 permanent Trash purge (owner decision 2026-12-01: built and switched
// off): a migration-credential CLI, never an HTTP route, job or MCP tool. Only
// scripts/purge-managed.mjs and tests load the purge module.
const PURGE_ONLY = "server/managed/trash-purge.mjs";

test("no server or app module imports the Trash purge", () => {
  const violations = [];
  for (const file of [
    ...sources(join(root, "server")),
    ...sources(join(root, "src")),
  ]) {
    const self = relative(root, file).split("\\").join("/");
    if (self === PURGE_ONLY) continue;
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(SPECIFIER))
      if (specifier.startsWith(".") && resolved(file, specifier) === PURGE_ONLY)
        violations.push(`${self} -> ${PURGE_ONLY}`);
  }
  assert.deepEqual(violations, []);
});

// Everything the backup modules load, transitively, inside the repository.
function backupImportClosure() {
  const seen = new Set(),
    packages = new Set(),
    pending = [...BACKUP_ONLY];
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const absolute = join(root, file);
    for (const [, specifier] of readFileSync(absolute, "utf8").matchAll(
      SPECIFIER,
    ))
      if (specifier.startsWith("."))
        pending.push(resolved(absolute, specifier));
      else packages.add(specifier);
  }
  return { files: [...seen].sort(), packages: [...packages].sort() };
}

test("the backup-only modules load no HTTP, identity, policy, route or repository code and no file access", () => {
  const { files, packages } = backupImportClosure();
  // Exactly these modules, transitively: no runtime store or repositories.
  assert.deepEqual(files, [
    // DG-136: the pure asset-kind registry (no imports) names kinds and paths.
    "server/managed/asset-kinds.mjs",
    "server/managed/backup-content-details.mjs",
    "server/managed/backup-export-services.mjs",
    "server/managed/backup-review-history.mjs",
    "server/managed/backup-rows.mjs",
    "server/managed/backup-store.mjs",
    "server/managed/export-paths.mjs",
    // DG-574: which kinds may own charts (pure, no imports).
    "server/managed/owned-charts.mjs",
    "server/managed/postgres-options.mjs",
    "server/managed/schema-version.mjs",
    "server/managed/store-errors.mjs",
    // DG-551: the picture formats and limits a theme holds (pure, no imports).
    "src/spec/theme-artwork-rules.mjs",
    // DG-549: the font formats and checks a theme holds (pure, no imports).
    "src/spec/theme-font-rules.mjs",
  ]);
  const forbidden = [
    /^server\/managed\/(?:http|app|start|composition|identity|identity-config|directory|dev-identity|policy|session-issue|api-keys|service-context|facts|postgres)\.mjs$/,
    /^server\/managed\/(?:routes|mcp|repositories)\//,
    /^server\/(?!managed\/)/,
  ];
  for (const file of files)
    for (const pattern of forbidden)
      assert.ok(!pattern.test(file), `the backup loads ${file}`);
  // Packages: the database driver and crypto only; no filesystem, network
  // server or process APIs (an injected writer stores the files).
  assert.deepEqual(packages, ["node:crypto", "pg"]);
});
