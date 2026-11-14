#!/usr/bin/env node
// The organization-words guard (DG-352): no file outside an organization's own pack folder
// may name an organization.
//
// Every pack declares, in the `guard` section of its pack.json, the words that belong to its
// organization (`words`), the history folders in which they may stay (`allow`) and single
// files that keep them for a recorded reason, each pinned to its exact content (`pinned`:
// path to SHA-256), and literal strings that only happen to contain a word (`ignore`, for
// example another vendor's symbol name). The word list lives in the pack because the list itself names the
// organization. A repository whose packs declare no words has nothing to check.
//
// The check reads file names and text contents, tracked files and untracked ones that git
// does not ignore, without regard to letter case. The folder of a pack
// that declares words is outside the check; every other pack folder is checked.
//
//   node scripts/check-organization-words.mjs [--root <dir>] [--limit <n>]
//
// Exit 0: no hit. Exit 1: hits, listed as `path:line: text` (or `path: file name`). Exit 2:
// the check could not run.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const GIT_OPTIONS = { encoding: "utf8", maxBuffer: 1024 * 1024 * 512 };

/** The guard sections of every pack under `<root>/pack`, merged. */
export function readGuard(root) {
  const packs = path.join(root, "pack");
  const guard = {
    packs: [],
    folders: [],
    words: [],
    allow: [],
    pinned: {},
    ignore: [],
  };
  if (!existsSync(packs)) return guard;
  for (const id of readdirSync(packs).sort()) {
    const file = path.join(packs, id, "pack.json");
    if (!existsSync(file) || !statSync(file).isFile()) continue;
    const section = JSON.parse(readFileSync(file, "utf8")).guard;
    if (!section || typeof section !== "object") continue;
    guard.packs.push(id);
    // A pack that declares words is an organization's pack: its own folder may carry them.
    // Every other pack folder (the neutral pack) is checked like the rest of the tree.
    if ((section.words ?? []).some((word) => word.trim().length > 0))
      guard.folders.push(`pack/${id}/`);
    for (const word of section.words ?? [])
      if (!guard.words.includes(word)) guard.words.push(word);
    for (const entry of section.allow ?? [])
      if (!guard.allow.includes(entry)) guard.allow.push(entry);
    Object.assign(guard.pinned, section.pinned ?? {});
    for (const entry of section.ignore ?? [])
      if (!guard.ignore.includes(entry)) guard.ignore.push(entry);
  }
  return guard;
}

const sha256 = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

function git(root, args, { allowExitOne = false } = {}) {
  try {
    return execFileSync("git", ["-C", root, ...args], GIT_OPTIONS);
  } catch (error) {
    if (allowExitOne && error.status === 1) return "";
    throw error;
  }
}

/**
 * Every hit under `root` for the given guard. A hit is `{ path, line, text, reason }`;
 * `line` is 0 for a file name or a pinned-file problem.
 */
export function findOrganizationWords(root, guard = readGuard(root)) {
  const hits = [];
  const words = guard.words.filter((word) => word.trim().length > 0);
  if (words.length === 0) return hits;
  const lowered = words.map((word) => word.toLowerCase());
  // A line (or a file name) is a hit only when a word is still there once every ignored
  // string is taken out of it.
  const ignored = (guard.ignore ?? [])
    .map((entry) => entry.toLowerCase())
    .filter(Boolean);
  const carries = (text) => {
    let rest = text.toLowerCase();
    for (const entry of ignored) rest = rest.split(entry).join("\u0000");
    return lowered.some((word) => rest.includes(word));
  };
  const pinned = new Set();
  for (const [file, expected] of Object.entries(guard.pinned)) {
    const absolute = path.join(root, file);
    if (!existsSync(absolute)) {
      hits.push({
        path: file,
        line: 0,
        text: "",
        reason: "pinned in a pack's guard section, but the file is gone",
      });
      continue;
    }
    if (sha256(absolute) === expected) pinned.add(file);
    else
      hits.push({
        path: file,
        line: 0,
        text: "",
        reason:
          "pinned in a pack's guard section, but its content changed since the pin was recorded",
      });
  }
  const outside = (file) =>
    (guard.folders ?? []).some((folder) => file.startsWith(folder)) ||
    pinned.has(file) ||
    guard.allow.some((entry) =>
      entry.endsWith("/") ? file.startsWith(entry) : file === entry,
    );

  const names = git(root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ])
    .split("\0")
    .filter(Boolean);
  for (const file of names) {
    if (outside(file)) continue;
    if (carries(file))
      hits.push({ path: file, line: 0, text: "", reason: "file name" });
  }

  const found = git(
    root,
    [
      "grep",
      "-z",
      "-n",
      "-I",
      "-i",
      "-F",
      "--untracked",
      ...words.flatMap((word) => ["-e", word]),
      "--",
      ".",
      ...(guard.folders ?? []).map((folder) => `:(exclude)${folder}`),
    ],
    { allowExitOne: true },
  );
  // With -z each match is `path NUL line NUL text NEWLINE`.
  for (const record of found.split("\n")) {
    if (!record) continue;
    const [file, line, ...rest] = record.split("\0");
    if (rest.length === 0 || outside(file)) continue;
    if (!carries(rest.join("\0"))) continue;
    hits.push({
      path: file,
      line: Number(line),
      text: rest.join("\0").trim().slice(0, 160),
      reason: "content",
    });
  }
  return hits;
}

function main(argv) {
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  let limit = 60;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--root") root = path.resolve(argv[(index += 1)]);
    else if (argv[index] === "--limit") limit = Number(argv[(index += 1)]);
    else {
      console.error(`unknown argument ${argv[index]}`);
      return 2;
    }
  }
  let guard;
  let hits;
  try {
    guard = readGuard(root);
    hits = findOrganizationWords(root, guard);
  } catch (error) {
    console.error(
      `organization words: the check could not run: ${error.message}`,
    );
    return 2;
  }
  if (guard.words.length === 0) {
    console.log(
      "organization words: no pack declares guard words; nothing to check",
    );
    return 0;
  }
  if (hits.length === 0) {
    console.log(
      `organization words: none outside the organization packs (${guard.words.length} words from ${guard.packs.join(", ")})`,
    );
    return 0;
  }
  const files = new Set(hits.map((hit) => hit.path));
  for (const hit of hits.slice(0, limit))
    console.error(
      hit.reason === "content"
        ? `${hit.path}:${hit.line}: ${hit.text}`
        : `${hit.path}: ${hit.reason}`,
    );
  if (hits.length > limit)
    console.error(
      `... and ${hits.length - limit} more (--limit <n> shows more)`,
    );
  console.error(
    `organization words: ${hits.length} hit(s) in ${files.size} file(s) outside the organization packs. ` +
      "Core files name no organization: move the value into the pack or reword it " +
      "(docs/organization-pack.md, Guard).",
  );
  return 1;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  process.exitCode = main(process.argv.slice(2));
