#!/usr/bin/env node
// The organization-words guard (DG-352): no file outside an organization's own pack folder
// may name an organization.
//
// Every pack declares, in the `guard` section of its pack.json, the words that belong to its
// organization (`words`), the history folders in which they may stay (`allow`) and single
// files that keep them for a recorded reason, each pinned to its exact content (`pinned`:
// path to SHA-256), and literal strings that only happen to contain a word (`ignore`, for
// example another vendor's symbol name). The word list lives in the pack because the list itself names the
// organization. A pack that must keep a name out without writing it down (the neutral pack,
// guarding against a former organization) lists it as `wordDigests` instead: the SHA-256 of
// the lowercased word. A digest matches a whole word only (a run of letters, or one part of
// a camelCase run), never a word inside a longer one. A repository whose packs declare no
// words and no digests has nothing to check.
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
    wordDigests: [],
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
    for (const digest of section.wordDigests ?? [])
      if (!guard.wordDigests.includes(digest)) guard.wordDigests.push(digest);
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

/** The whole words of a text, lowercased: each run of letters and each camelCase part of it. */
function wholeWords(text) {
  const found = new Set();
  for (const run of text.match(/[A-Za-z]+/g) ?? []) {
    found.add(run.toLowerCase());
    for (const part of run.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? [])
      found.add(part.toLowerCase());
  }
  return found;
}

/**
 * A test `(text) => boolean`: does the text carry one of the guard's words or digested
 * words once every ignored string is taken out of it? Null when the guard has neither.
 */
export function organizationWordTest(guard) {
  const lowered = (guard.words ?? [])
    .filter((word) => word.trim().length > 0)
    .map((word) => word.toLowerCase());
  const digests = new Set(guard.wordDigests ?? []);
  if (lowered.length === 0 && digests.size === 0) return null;
  const ignored = (guard.ignore ?? [])
    .map((entry) => entry.toLowerCase())
    .filter(Boolean);
  const verdicts = new Map();
  const digested = (word) => {
    if (!verdicts.has(word))
      verdicts.set(
        word,
        digests.has(createHash("sha256").update(word).digest("hex")),
      );
    return verdicts.get(word);
  };
  return (text) => {
    let rest = text;
    for (const entry of ignored)
      rest = rest.replace(
        new RegExp(entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
        "\u0000",
      );
    if (lowered.some((word) => rest.toLowerCase().includes(word))) return true;
    if (digests.size === 0) return false;
    for (const word of wholeWords(rest)) if (digested(word)) return true;
    return false;
  };
}

/** True when the first bytes hold no NUL, as git's own text test does. */
const isText = (bytes) => !bytes.subarray(0, 8000).includes(0);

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
  const carries = organizationWordTest(guard);
  if (carries === null) return hits;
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

  // A digested word cannot be handed to git grep, so with digests every text file is read.
  if ((guard.wordDigests ?? []).length > 0) {
    for (const file of names) {
      if (outside(file)) continue;
      const absolute = path.join(root, file);
      if (!existsSync(absolute) || !statSync(absolute).isFile()) continue;
      const bytes = readFileSync(absolute);
      if (!isText(bytes)) continue;
      bytes
        .toString("utf8")
        .split("\n")
        .forEach((text, index) => {
          if (carries(text))
            hits.push({
              path: file,
              line: index + 1,
              text: text.trim().slice(0, 160),
              reason: "content",
            });
        });
    }
    return hits;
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
  if (guard.words.length === 0 && guard.wordDigests.length === 0) {
    console.log(
      "organization words: no pack declares guard words; nothing to check",
    );
    return 0;
  }
  if (hits.length === 0) {
    const digests =
      guard.wordDigests.length > 0
        ? ` and ${guard.wordDigests.length} digested words`
        : "";
    console.log(
      `organization words: none outside the organization packs (${guard.words.length} words${digests} from ${guard.packs.join(", ")})`,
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
