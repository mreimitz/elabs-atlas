#!/usr/bin/env node
// The neutral snapshot export (DG-353): the files an organization-free copy of this repository
// is made of, written into a folder outside the repository, and the checks that prove the copy
// is clean.
//
// What is left out is data, never a name in this script:
//   - every pack folder except the neutral one (`pack/<id>/`, id other than `neutral`);
//   - every history folder or file a pack lists under `guard.allow` in its pack.json (the same
//     list the organization-words guard reads, scripts/check-organization-words.mjs);
//   - the checks of each such history folder, `scripts/history-checks/<folder>/` (tests that
//     read that folder, scripts/pack-checks.mjs), which travel with it.
// Only files git tracks are exported, read from the working tree.
//
//   node scripts/export-neutral-snapshot.mjs --out <folder> [--root <dir>] [--verify]
//   node scripts/export-neutral-snapshot.mjs --verify-only --out <folder> [--root <dir>]
//
// `--verify` runs three checks on the export, with the word list, the pinned exemptions and
// the source inventories read from the SOURCE repository (the export no longer holds them):
//   1. words:   no file name or text content carries a guard word. A file the source pins
//               (`guard.pinned`, unchanged content) is listed separately as a carried exemption.
//   2. hashes:  no exported file has the SHA-256 of a file listed in a pack's source inventory
//               (`pack/<id>/curation/*source-inventory.json`, `files`: path to SHA-256).
//   3. secrets: no exported text matches a known credential pattern (see SECRET_PATTERNS; a
//               pattern scan, not a replacement for a dedicated scanner). Sample values that
//               tests need are recorded, per file, pattern and count, in
//               scripts/export-neutral-snapshot.samples.json; one more match than recorded
//               and every match in that file is a finding again.
//
// Exit 0: exported (and, when asked, verified clean). Exit 1: a check found something. Exit 2:
// the export could not run.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readGuard } from "./check-organization-words.mjs";

export const NEUTRAL_PACK = "neutral";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Ids of the pack folders under `<root>/pack` that hold a pack.json. */
function packIds(root) {
  const packs = path.join(root, "pack");
  if (!existsSync(packs)) return [];
  return readdirSync(packs)
    .filter((id) => existsSync(path.join(packs, id, "pack.json")))
    .sort();
}

/** Tests that read a history folder live under this folder, at that folder's own path. */
export const HISTORY_CHECKS = "scripts/history-checks/";

/**
 * The path prefixes and single files the snapshot leaves out. A history folder's checks
 * (`scripts/history-checks/<folder>/`, scripts/pack-checks.mjs) are left out with it.
 */
export function snapshotExclusions(root, guard = readGuard(root)) {
  return [
    ...packIds(root)
      .filter((id) => id !== NEUTRAL_PACK)
      .map((id) => `pack/${id}/`),
    ...guard.allow,
    ...guard.allow
      .filter((entry) => entry.endsWith("/"))
      .map((folder) => `${HISTORY_CHECKS}${folder}`),
  ];
}

const excludedBy = (exclusions) => (file) =>
  exclusions.some((entry) =>
    entry.endsWith("/") ? file.startsWith(entry) : file === entry,
  );

/** The tracked files of `root` that belong to the neutral snapshot. */
export function snapshotFiles(root, exclusions = snapshotExclusions(root)) {
  const excluded = excludedBy(exclusions);
  return execFileSync("git", ["-C", root, "ls-files", "-z"], {
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 512,
  })
    .split("\0")
    .filter((file) => file && !excluded(file))
    .filter((file) => {
      // A tracked file deleted in the working tree is not part of the snapshot.
      try {
        lstatSync(path.join(root, file));
        return true;
      } catch {
        return false;
      }
    });
}

function insideOf(parent, child) {
  const relative = path.relative(parent, child);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

/**
 * Write the neutral snapshot of `root` into `out`. `out` must lie outside `root` and be
 * missing or empty. Returns `{ files, exclusions }`.
 */
export function exportNeutralSnapshot({ root, out }) {
  const source = realpathSync(root);
  const target = path.resolve(out);
  const targetParent = existsSync(target)
    ? realpathSync(target)
    : path.join(
        existsSync(path.dirname(target))
          ? realpathSync(path.dirname(target))
          : path.dirname(target),
        path.basename(target),
      );
  if (insideOf(source, targetParent))
    throw new Error("the target folder must lie outside the repository");
  if (existsSync(target) && readdirSync(target).length > 0)
    throw new Error("the target folder must be missing or empty");
  const exclusions = snapshotExclusions(source);
  const files = snapshotFiles(source, exclusions);
  for (const file of files) {
    const from = path.join(source, file);
    const to = path.join(target, file);
    mkdirSync(path.dirname(to), { recursive: true });
    const stat = lstatSync(from);
    if (stat.isSymbolicLink()) symlinkSync(readlinkSync(from), to);
    else copyFileSync(from, to);
  }
  return { files, exclusions };
}

/** Every regular file under `directory`, as paths relative to it; `.git` and `node_modules` are skipped. */
export function walk(directory, relative = "") {
  const found = [];
  for (const entry of readdirSync(path.join(directory, relative), {
    withFileTypes: true,
  })) {
    const file = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      found.push(...walk(directory, file));
    } else if (entry.isFile()) found.push(file);
  }
  return found.sort();
}

const isText = (bytes) => !bytes.subarray(0, 8000).includes(0);

/**
 * Credential shapes. Each is specific enough to be a finding on its own; a generic
 * "password = ..." rule is left out on purpose, it only finds test fixtures.
 */
export const SECRET_PATTERNS = [
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["AWS access key id", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["GitHub token", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/],
  ["GitHub fine-grained token", /\bgithub_pat_[A-Za-z0-9_]{60,}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{20,}\b/],
  ["model provider key", /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["Azure storage account key", /AccountKey=[A-Za-z0-9+/]{60,}={0,2}/],
  ["Azure shared access signature", /[?&]sig=[A-Za-z0-9%+/]{40,}(?:%3D|=)/],
  [
    "connection string with a password",
    /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|amqps?|redis):\/\/[^\s:/@"'`$<{]+:(?!password@)[^\s@"'`$<{*]{8,}@(?!localhost|127\.0\.0\.1|db\b|postgres\b|example)/,
  ],
  [
    "signed web token",
    /\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/,
  ],
];

/**
 * The recorded sample values: `{ samples: [{ path, label, count, reason }] }`. A file may hold
 * exactly `count` matches of `label`; any other number reports them all.
 */
export function readSamples(root) {
  const file = path.join(root, "scripts/export-neutral-snapshot.samples.json");
  if (!existsSync(file)) return [];
  return JSON.parse(readFileSync(file, "utf8")).samples ?? [];
}

/** The SHA-256 values of every pack's source inventory under `<root>/pack`. */
export function sourceInventoryHashes(root) {
  const hashes = new Map();
  for (const id of packIds(root)) {
    const curation = path.join(root, "pack", id, "curation");
    if (!existsSync(curation) || !statSync(curation).isDirectory()) continue;
    for (const name of readdirSync(curation).sort()) {
      if (!name.endsWith("source-inventory.json")) continue;
      const files =
        JSON.parse(readFileSync(path.join(curation, name), "utf8")).files ?? {};
      for (const [file, hash] of Object.entries(files))
        if (typeof hash === "string")
          hashes.set(
            hash.toLowerCase(),
            `pack/${id}/curation/${name}: ${file}`,
          );
    }
  }
  return hashes;
}

/**
 * Check an exported folder against the source repository's guard and inventories.
 * Returns `{ files, words, pinned, hashes, secrets }`; the export is clean when `words`,
 * `hashes` and `secrets` are empty. `pinned` lists the exemptions carried into the export.
 */
export function verifyNeutralSnapshot({ root, out }) {
  const guard = readGuard(root);
  const lowered = guard.words
    .filter((word) => word.trim().length > 0)
    .map((word) => word.toLowerCase());
  // As in the guard: a word counts only when it is still there once every ignored string
  // (`guard.ignore`, such as another vendor's symbol name) is taken out.
  const ignored = (guard.ignore ?? [])
    .map((entry) => entry.toLowerCase())
    .filter(Boolean);
  const carries = (text) => {
    let rest = text.toLowerCase();
    for (const entry of ignored) rest = rest.split(entry).join("\u0000");
    return lowered.some((word) => rest.includes(word));
  };
  const inventory = sourceInventoryHashes(root);
  const samples = readSamples(root);
  const files = walk(out);
  const result = {
    files: files.length,
    words: [],
    pinned: [],
    hashes: [],
    secrets: [],
    samples: 0,
  };
  for (const file of files) {
    const bytes = readFileSync(path.join(out, file));
    const hash = sha256(bytes);
    if (inventory.has(hash))
      result.hashes.push({ path: file, source: inventory.get(hash) });
    const text = isText(bytes) ? bytes.toString("utf8") : null;
    const lines = text === null ? [] : text.split("\n");
    const wordHits = [];
    const secretHits = [];
    if (carries(file))
      wordHits.push({ path: file, line: 0, text: "file name" });
    lines.forEach((line, index) => {
      if (carries(line))
        wordHits.push({
          path: file,
          line: index + 1,
          text: line.trim().slice(0, 160),
        });
      for (const [label, pattern] of SECRET_PATTERNS)
        if (pattern.test(line))
          secretHits.push({ path: file, line: index + 1, label });
    });
    for (const [label] of SECRET_PATTERNS) {
      const hits = secretHits.filter((hit) => hit.label === label);
      const recorded = samples.find(
        (sample) => sample.path === file && sample.label === label,
      );
      if (recorded && recorded.count === hits.length)
        result.samples += hits.length;
      else result.secrets.push(...hits);
    }
    if (wordHits.length === 0) continue;
    if (guard.pinned[file] === hash)
      result.pinned.push({ path: file, hits: wordHits.length });
    else result.words.push(...wordHits);
  }
  return result;
}

function report(result, limit) {
  const list = (items, format) => {
    for (const item of items.slice(0, limit))
      console.error(`  ${format(item)}`);
    if (items.length > limit)
      console.error(`  ... and ${items.length - limit} more`);
  };
  console.log(`checked ${result.files} exported file(s)`);
  console.log(`words:   ${result.words.length} hit(s)`);
  list(result.words, (hit) =>
    hit.line
      ? `${hit.path}:${hit.line}: ${hit.text}`
      : `${hit.path}: ${hit.text}`,
  );
  console.log(
    `pinned:  ${result.pinned.length} file(s) carried with a recorded exemption`,
  );
  for (const item of result.pinned)
    console.log(`  ${item.path} (${item.hits} line(s))`);
  console.log(
    `hashes:  ${result.hashes.length} match(es) with a source inventory`,
  );
  list(result.hashes, (hit) => `${hit.path} = ${hit.source}`);
  console.log(
    `secrets: ${result.secrets.length} finding(s), ${result.samples} recorded sample value(s) passed over`,
  );
  list(result.secrets, (hit) => `${hit.path}:${hit.line}: ${hit.label}`);
}

function main(argv) {
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  let out = null;
  let verify = false;
  let exportFirst = true;
  let limit = 60;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--root") root = path.resolve(argv[(index += 1)]);
    else if (arg === "--out") out = path.resolve(argv[(index += 1)]);
    else if (arg === "--limit") limit = Number(argv[(index += 1)]);
    else if (arg === "--verify") verify = true;
    else if (arg === "--verify-only") {
      verify = true;
      exportFirst = false;
    } else {
      console.error(`unknown argument ${arg}`);
      return 2;
    }
  }
  if (!out) {
    console.error("--out <folder> is required");
    return 2;
  }
  try {
    if (exportFirst) {
      const { files, exclusions } = exportNeutralSnapshot({ root, out });
      console.log(`exported ${files.length} file(s) to ${out}`);
      console.log(`left out: ${exclusions.join(", ") || "nothing"}`);
    }
    if (!verify) return 0;
    const result = verifyNeutralSnapshot({ root, out });
    report(result, limit);
    return result.words.length + result.hashes.length + result.secrets.length
      ? 1
      : 0;
  } catch (error) {
    console.error(`neutral snapshot: ${error.message}`);
    return 2;
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  process.exitCode = main(process.argv.slice(2));
