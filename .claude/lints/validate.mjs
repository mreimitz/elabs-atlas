#!/usr/bin/env node

import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import YAML from "yaml";

const claudeRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const repoRoot = path.dirname(claudeRoot);
const errors = [];
const notes = [];
const names = new Set();
// History folders: records that a checkout may lack, such as the neutral export
// (scripts/export-neutral-snapshot.mjs leaves them out). A rule scoped inside one that is absent
// is noted, not failed; once the folder exists its scopes are checked like any other.
const HISTORY_FOLDERS = [
  "planning/",
  "docs/findings/",
  "docs/releases/",
  "Claude outputs/",
  "mcp/evaluation/",
];

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

function fail(file, message) {
  errors.push(`${path.relative(repoRoot, file)}: ${message}`);
}

async function markdownFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        // Test fixtures deliberately contain malformed instruction files.
        if (entry.name === "fixtures" && path.basename(dir) === "tests")
          return [];
        return markdownFiles(file);
      }
      return entry.isFile() && file.endsWith(".md") ? [file] : [];
    }),
  );
  return nested.flat();
}

function frontmatter(file, source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    fail(file, "missing YAML frontmatter");
    return null;
  }
  try {
    const value = YAML.parse(match[1], { uniqueKeys: true });
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      fail(file, "frontmatter must be a mapping");
      return null;
    }
    return value;
  } catch (error) {
    fail(file, `invalid YAML frontmatter: ${error.message}`);
    return null;
  }
}

function nonempty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

async function validateReferences(file, source) {
  for (const match of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const target = match[1].split("#", 1)[0];
    if (!target || /^(?:https?:|mailto:)/.test(target)) continue;
    if (!(await exists(path.resolve(path.dirname(file), target)))) {
      fail(file, `broken Markdown link: ${target}`);
    }
  }
}

// DG-405: run logs and hand-off notes are local to the maintainer's machine; none may be tracked.
if (await exists(path.join(repoRoot, "scripts/check-public-tree.mjs"))) {
  const { checkPublicTree } = await import(
    pathToFileURL(path.join(repoRoot, "scripts/check-public-tree.mjs")).href
  );
  errors.push(...checkPublicTree(repoRoot));
}

const entry = path.join(claudeRoot, "CLAUDE.md");
if (!(await exists(entry))) fail(entry, "missing project entry point");
else {
  const source = await readFile(entry, "utf8");
  if (source.split(/\r?\n/).length > 200)
    fail(entry, "keep the entry point below 200 lines");
  await validateReferences(entry, source);
}

for (const kind of ["rules", "agents", "skills"]) {
  const dir = path.join(claudeRoot, kind);
  if (!(await exists(dir))) {
    fail(dir, "missing directory");
    continue;
  }
  const files = await markdownFiles(dir);
  if (files.length === 0) fail(dir, "no Markdown definitions found");
  for (const file of files) {
    const source = await readFile(file, "utf8");
    await validateReferences(file, source);
    // A skill folder may carry references/ and README files; only SKILL.md and
    // files directly under skills/ are definitions.
    if (
      kind === "skills" &&
      path.basename(file) !== "SKILL.md" &&
      path.dirname(file) !== dir
    )
      continue;
    const meta = frontmatter(file, source);
    if (!meta) continue;

    if (kind === "rules") {
      if (!Array.isArray(meta.paths) || meta.paths.length === 0) {
        fail(file, "rule needs a nonempty paths list");
      } else {
        for (const pattern of meta.paths) {
          if (
            !nonempty(pattern) ||
            path.isAbsolute(pattern) ||
            pattern.includes("..")
          ) {
            fail(file, `invalid scoped path: ${String(pattern)}`);
            continue;
          }
          const fixedPrefix = pattern.split(/[?*[{]/, 1)[0].replace(/\/$/, "");
          const anchor = path.resolve(repoRoot, fixedPrefix || ".");
          if (!(await exists(anchor))) {
            const parent = path.dirname(anchor);
            const matchesPrefix =
              (await exists(parent)) &&
              (await readdir(parent)).some((entry) =>
                entry.startsWith(path.basename(anchor)),
              );
            const history = HISTORY_FOLDERS.find((folder) =>
              pattern.startsWith(folder),
            );
            if (
              !matchesPrefix &&
              history &&
              !(await exists(path.join(repoRoot, history)))
            )
              notes.push(
                `${path.relative(repoRoot, file)}: ${pattern} is inside ${history}, absent in this checkout: not checked`,
              );
            else if (!matchesPrefix)
              fail(file, `path scope has no existing anchor: ${pattern}`);
          }
        }
      }
    } else {
      if (!nonempty(meta.name) || !nonempty(meta.description)) {
        fail(file, "name and description are required");
      } else {
        if (names.has(meta.name)) fail(file, `duplicate name: ${meta.name}`);
        names.add(meta.name);
        const expected =
          kind === "skills"
            ? path.basename(path.dirname(file))
            : path.basename(file, ".md");
        if (meta.name !== expected) fail(file, `name must match ${expected}`);
      }
      if (kind === "skills" && path.basename(file) !== "SKILL.md") {
        fail(file, "skills must use SKILL.md");
      }
      if (kind === "agents" && !nonempty(meta.tools)) {
        fail(file, "implementing agents need an explicit tools list");
      }
    }
  }
}

const commandsDir = path.join(claudeRoot, "commands");
if (await exists(commandsDir)) {
  for (const file of await markdownFiles(commandsDir)) {
    const source = await readFile(file, "utf8");
    await validateReferences(file, source);
    const meta = frontmatter(file, source);
    if (meta && !nonempty(meta.description))
      fail(file, "command needs a description");
    const commandName = path.basename(file, ".md");
    if (
      names.has(commandName) &&
      !(await exists(path.join(claudeRoot, "skills", commandName)))
    )
      fail(
        file,
        `command name collides with another definition: ${commandName}`,
      );
  }
}

const settingsFile = path.join(claudeRoot, "settings.json");
if (await exists(settingsFile)) {
  let settings = null;
  try {
    settings = JSON.parse(await readFile(settingsFile, "utf8"));
  } catch (error) {
    fail(settingsFile, `invalid JSON: ${error.message}`);
  }
  for (const groups of Object.values(settings?.hooks ?? {})) {
    for (const group of groups) {
      for (const hook of group.hooks ?? []) {
        for (const match of String(hook.command ?? "").matchAll(
          /\$CLAUDE_PROJECT_DIR\/([^"'\s]+)/g,
        )) {
          if (!(await exists(path.join(repoRoot, match[1]))))
            fail(settingsFile, `hook script does not exist: ${match[1]}`);
        }
      }
    }
  }
}

const packageJson = JSON.parse(
  await readFile(path.join(repoRoot, "package.json"), "utf8"),
);
for (const script of [
  "dev",
  "check",
  "format:check",
  "schema:build",
  "lint:claude",
  "hooks:test",
]) {
  if (!nonempty(packageJson.scripts?.[script]))
    fail(entry, `documented pnpm script is missing: ${script}`);
}

if (notes.length) console.log(notes.join("\n"));
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    "Claude instructions valid: entry point, rules, agents, skills, commands, hooks, links, and scripts.",
  );
}
