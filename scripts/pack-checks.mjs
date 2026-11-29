#!/usr/bin/env node
// The active organization pack's checks (docs/organization-pack.md, "Checks"): test files under
// `pack/<id>/checks/` that only make sense with that pack's content. The application never loads
// them; the unit tests (`pnpm test`, and `pnpm gate` through scripts/gate-plan.mjs) run them
// beside scripts/tests/ when that pack is active. Another pack's checks never run.
//
// A history folder's checks work the same way: test files under `scripts/history-checks/<folder>/`
// that read a history folder the neutral export leaves out (`planning/`, `mcp/evaluation/`; see
// scripts/export-neutral-snapshot.mjs, which leaves the checks out with it). They run wherever
// they are present, so the full repository runs them and the export has none.
//
//   node scripts/pack-checks.mjs     print the active pack's check files and the history
//                                    checks, one per line
//
// This module imports nothing outside Node, so the gate's plan stays loadable on its own; the
// pack loader is read only when the active pack is asked for.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("..", import.meta.url));

/** A pack check: `pack/<id>/checks/…/<name>.test.mjs` (group 1 is the pack id). */
export const PACK_CHECK =
  /^pack\/([^/]+)\/checks\/(?:[^/]+\/)*[^/]+\.test\.mjs$/;

/** A history folder's check: `scripts/history-checks/<folder path>/<name>.test.mjs`. */
export const HISTORY_CHECK =
  /^scripts\/history-checks\/(?:[^/]+\/)+[^/]+\.test\.mjs$/;

/** Whether `file` (repository-relative, `/`-separated) is a check of the pack `packId`. */
export const isPackCheck = (file, packId) =>
  Boolean(packId) && PACK_CHECK.exec(file)?.[1] === packId;

/** The active pack's id, as the application resolves it (server/organization-pack.mjs). */
export async function activePackId({
  root = repository,
  env = process.env,
} = {}) {
  const { resolvePackId } = await import("../server/organization-pack.mjs");
  return resolvePackId({ root, env }).id;
}

/** The pack `id`'s check files, repository-relative and sorted; none without a checks folder. */
export function packCheckFiles({ root = repository, id }) {
  return testFiles(root, join(root, "pack", id, "checks")).filter((file) =>
    isPackCheck(file, id),
  );
}

/**
 * Every JavaScript file of the pack `id`'s checks folder (`.mjs`, `.js`, `.cjs`; tests, helpers
 * and fixtures alike), repository-relative and sorted. The import scan reads all of them; only
 * `packCheckFiles` are run as tests.
 */
export function packCheckSources({ root = repository, id }) {
  const prefix = `pack/${id}/checks/`;
  return testFiles(root, join(root, "pack", id, "checks")).filter(
    (file) => file.startsWith(prefix) && /\.(mjs|js|cjs)$/.test(file),
  );
}

/**
 * Every symbolic link (file or folder) under the pack `id`'s checks folder, repository-relative
 * and sorted. A link could lead a check to core files the import scan never reads.
 */
export function packCheckLinks({ root = repository, id }) {
  const folder = join(root, "pack", id, "checks");
  let entries;
  try {
    entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const prefix = root.replace(/\/?$/, "/");
  return entries
    .filter((entry) => entry.isSymbolicLink())
    .map((entry) =>
      join(entry.parentPath ?? entry.path, entry.name)
        .slice(prefix.length)
        .split("\\")
        .join("/"),
    )
    .sort();
}

/** The history checks present, repository-relative and sorted; none without the folder. */
export function historyCheckFiles({ root = repository } = {}) {
  return testFiles(root, join(root, "scripts", "history-checks")).filter(
    (file) => HISTORY_CHECK.test(file),
  );
}

function testFiles(root, folder) {
  let entries;
  try {
    entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const prefix = root.replace(/\/?$/, "/");
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath ?? entry.path, entry.name)
        .slice(prefix.length)
        .split("\\")
        .join("/"),
    )
    .sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  for (const file of [
    ...packCheckFiles({ id: await activePackId() }),
    ...historyCheckFiles(),
  ])
    console.log(file);
