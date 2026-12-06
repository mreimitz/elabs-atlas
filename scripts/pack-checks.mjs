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
// pack loader is read only when the active pack is asked for, TypeScript only when
// `atlas pack check` scans a pack's checks for core path literals (corePathProbes).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, posix } from "node:path";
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

/** The kit's folder: a pack check reads the core through it, so naming it is no probe. */
const KIT_FOLDER = "test-kit";

/**
 * The kit's fixture roots (test-kit/fixtures/layers.mjs, FIXTURE_ROOTS; a test keeps the two
 * equal, and this module imports nothing of the kit so the gate's plan loads on its own): the kit
 * names a fixture by its repository path below one of them.
 */
export const KIT_FIXTURE_ROOTS = Object.freeze([
  "tests/fixtures/",
  "scripts/tests/fixtures/",
  "scripts/fixtures/",
]);

/**
 * The core's top-level folders a pack check must not reach into: every top-level folder of
 * each of `roots` (the repository's own, made ones such as node_modules/ and dist/ included),
 * except the kit's. `pack` stays in: another pack's folder is the core's too.
 */
export function coreFolders(...roots) {
  const folders = new Set();
  for (const root of roots) {
    let names;
    try {
      names = readdirSync(root);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    for (const name of names) {
      if (name === KIT_FOLDER) continue;
      try {
        if (statSync(join(root, name)).isDirectory()) folders.add(name);
      } catch {
        // A dangling link names no folder.
      }
    }
  }
  return [...folders].sort();
}

/**
 * The core folder a path literal of `file` (a repository-relative file of the pack `id`'s
 * checks) names, or null. A relative literal is resolved against the file's folder; a bare one
 * (`src/x`, `/app/src/x`, or `/src/x` right after a template substitution) names its first
 * segment, unless the pack has a top-level entry of that name itself (its own `workspace/`).
 * Catalog references are data, so `catalog/<name>` counts only with a file extension or below
 * `catalog/parts/`. A Vite query or hash (`x.yaml?raw`) is no part of the path. A relative
 * literal that climbs out of the pack's own folder into `pack/` but names no pack there
 * (`../../pack/<id>/workspace/x.yaml?raw`, written against another base such as the
 * repository root) names the repository root. A bare literal below one of the kit's fixture
 * roots (KIT_FIXTURE_ROOTS) is a fixture name the kit reads, not a probe.
 */
function probedFolder(literal, { file, root, id, folders, afterSubstitution }) {
  if (!literal || /\s/.test(literal)) return null;
  const text = literal.replace(/[?#].*$/s, "");
  if (!text) return null;
  const relativeLiteral = /^\.\.?(?:\/|$)/.test(text);
  let path;
  if (relativeLiteral) {
    path = posix.normalize(posix.join(posix.dirname(file), text));
    if (path === "." || path === "./") return ".";
    if (path.startsWith("../")) return null;
    const [top, name = ""] = path.split("/");
    if (top === "pack" && name !== id && !existsSync(join(root, "pack", name)))
      return ".";
  } else {
    path = text.startsWith("/app/")
      ? text.slice("/app/".length)
      : afterSubstitution && text.startsWith("/")
        ? text.slice(1)
        : text;
    if (path.startsWith("/") || !path.includes("/")) return null;
  }
  const [first, second = ""] = path.split("/");
  if (first === KIT_FOLDER) return null;
  if (first === "pack") {
    if (second === id) return null;
    return second && existsSync(join(root, "pack", second))
      ? `pack/${second}/`
      : "pack/";
  }
  if (!folders.includes(first)) return null;
  if (!relativeLiteral) {
    if (existsSync(join(root, "pack", id, first))) return null;
    // The kit names a fixture by its repository path below one of its fixture roots
    // (`readFixture("tests/fixtures/stories/x.md")`, layered with the pack's own fixtures), so
    // such a literal is an argument to the kit, not a probe (since kit 1.2.0).
    if (KIT_FIXTURE_ROOTS.some((prefix) => path.startsWith(prefix)))
      return null;
    if (
      first === "catalog" &&
      !path.startsWith("catalog/parts/") &&
      !/\.[A-Za-z0-9]+$/.test(path.split("/").at(-1))
    )
      return null;
  }
  return `${first}/`;
}

/**
 * The probes of the pack `id`'s checks (`atlas pack check` warns, it does not refuse): each
 * string literal or template part of `files` (repository-relative; default every JavaScript file
 * of the checks folder) that names a core folder (`coreFolders`) rather than reading it through
 * the pack test kit, as `{ file, line, literal, folder }` (`folder` is `src/`, `pack/<id>/` or
 * `.` for the repository root). Module specifiers are left to the
 * import scan, which refuses them. TypeScript (installed with the core) is read only when asked.
 */
export function corePathProbes({
  root = repository,
  id,
  files = packCheckSources({ root, id }),
  folders = coreFolders(root),
}) {
  const ts = createRequire(import.meta.url)("typescript");
  const probes = [];
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8");
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    );
    const specifiers = new Set();
    const visit = (node) => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier
      )
        specifiers.add(node.moduleSpecifier);
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) &&
            node.expression.text === "require")) &&
        node.arguments[0]
      )
        specifiers.add(node.arguments[0]);
      const part =
        ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
          ? { literal: node.text, afterSubstitution: false }
          : ts.isTemplateHead(node)
            ? { literal: node.text, afterSubstitution: false }
            : ts.isTemplateMiddle(node) || ts.isTemplateTail(node)
              ? { literal: node.text, afterSubstitution: true }
              : null;
      if (part && !specifiers.has(node)) {
        const folder = probedFolder(part.literal, {
          file,
          root,
          id,
          folders,
          afterSubstitution: part.afterSubstitution,
        });
        if (folder)
          probes.push({
            file,
            line:
              source.getLineAndCharacterOfPosition(node.getStart(source)).line +
              1,
            literal: part.literal,
            folder,
          });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return probes;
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
