#!/usr/bin/env node
// Organization inventory: lists every tracked file that mentions an
// organization word (in its content or its path) and classifies it with
// ordered rules read from the pack directory.
//
// Usage: node scripts/pack-inventory.mjs <pack-dir> [--check]
//
// Rules file: <pack-dir>/split/inventory-rules.json
//   { "words": ["..."], "rules": [ { "match": "<glob|prefix>", "class": "...", "note": "..." } ] }
// Classes: neutralize, move-to-pack, history. Files under <pack-dir> are
// class "pack" automatically. First matching rule wins. A file no rule
// matches is unclassified: the script prints it and exits 1, so a new area
// of the repository is noticed instead of silently filed.
//
// Output: <pack-dir>/split/inventory.tsv (path, class, note) and a summary
// block at the top of <pack-dir>/split/README.md between marker comments.
// With --check nothing is written; exit 1 on unclassified files or when the
// checked-in list differs from a fresh run.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const CLASSES = ["neutralize", "move-to-pack", "history"];
const START = "<!-- inventory-summary:start -->";
const END = "<!-- inventory-summary:end -->";

function git(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });
}

function splitZ(text) {
  return text.split("\0").filter(Boolean);
}

/** Glob to RegExp: ** crosses folders, * and ? stay inside one folder. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          re += "(?:.*/)?";
        } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** A match with glob characters is a glob; "dir/" is a prefix; else exact or folder. */
export function matcher(match) {
  if (/[*?]/.test(match)) {
    const re = globToRegExp(match);
    return (p) => re.test(p);
  }
  if (match.endsWith("/")) return (p) => p.startsWith(match);
  return (p) => p === match || p.startsWith(`${match}/`);
}

export function loadRules(packDir, cwd) {
  const file = join(cwd, packDir, "split", "inventory-rules.json");
  if (!existsSync(file)) throw new Error(`missing rules file: ${file}`);
  const cfg = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(cfg.words) || cfg.words.length === 0) {
    throw new Error('rules file needs a non-empty "words" array');
  }
  const rules = (cfg.rules ?? []).map((r, i) => {
    if (!CLASSES.includes(r.class)) {
      throw new Error(
        `rule ${i} (${r.match}): class must be one of ${CLASSES.join(", ")}`,
      );
    }
    if (!r.match || !r.note)
      throw new Error(`rule ${i}: match and note are required`);
    return { ...r, test: matcher(r.match) };
  });
  return { words: cfg.words, rules };
}

export function listMentions(words, packDir, cwd) {
  const pack = packDir.replace(/\/+$/, "");
  const tracked = splitZ(git(["ls-files", "-z"], cwd));
  const untrackedPack = splitZ(
    git(["ls-files", "-z", "--others", "--exclude-standard", "--", pack], cwd),
  );
  const candidates = new Set([...tracked, ...untrackedPack]);
  const hits = new Set();
  const lower = words.map((w) => w.toLowerCase());
  for (const p of candidates) {
    const pl = p.toLowerCase();
    if (lower.some((w) => pl.includes(w))) hits.add(p);
  }
  const args = ["grep", "-I", "-i", "-l", "-z", "--untracked", "-F"];
  for (const w of words) args.push("-e", w);
  let out = "";
  try {
    out = git(args, cwd);
  } catch (e) {
    if (e.status !== 1) throw e; // 1 = no match
  }
  for (const p of splitZ(out)) if (candidates.has(p)) hits.add(p);
  return [...hits].sort();
}

export function classify(paths, rules, packDir) {
  const pack = packDir.replace(/\/+$/, "") + "/";
  const generated = new Set([
    `${pack}split/inventory.tsv`,
    `${pack}split/README.md`,
  ]);
  const rows = [];
  const unclassified = [];
  const historySeen = new Set();
  for (const p of paths) {
    if (generated.has(p)) continue;
    if (p.startsWith(pack)) {
      rows.push({ path: p, cls: "pack", note: "organization pack itself" });
      continue;
    }
    const rule = rules.find((r) => r.test(p));
    if (!rule) unclassified.push(p);
    else if (rule.class === "history") {
      // History is classified by its rule, one row per rule: these folders
      // grow with every planning or release note and are never neutralized,
      // so listing each file would make the list stale on unrelated work.
      if (!historySeen.has(rule.match)) {
        historySeen.add(rule.match);
        rows.push({ path: rule.match, cls: rule.class, note: rule.note });
      }
    } else rows.push({ path: p, cls: rule.class, note: rule.note });
  }
  rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { rows, unclassified };
}

export function toTsv(rows) {
  return (
    [
      "path\tclass\tnote",
      ...rows.map((r) => `${r.path}\t${r.cls}\t${r.note}`),
    ].join("\n") + "\n"
  );
}

function area(p) {
  const i = p.indexOf("/");
  return i === -1 ? "(root)" : p.slice(0, i);
}

export function summary(rows) {
  const byClass = {};
  const byArea = {};
  for (const r of rows) {
    byClass[r.cls] = (byClass[r.cls] ?? 0) + 1;
    const a = (byArea[area(r.path)] ??= {});
    a[r.cls] = (a[r.cls] ?? 0) + 1;
  }
  const classes = [...CLASSES, "pack"].filter((c) => byClass[c]);
  const lines = [START, "", `Files listed: ${rows.length}`, ""];
  lines.push(
    ...table(
      ["Class", "Files"],
      classes.map((c) => [c, byClass[c]]),
    ),
    "",
    ...table(
      ["Top-level area", ...classes],
      Object.keys(byArea)
        .sort()
        .map((a) => [a, ...classes.map((c) => byArea[a][c] ?? 0)]),
    ),
    "",
    END,
  );
  return lines.join("\n");
}

// A Markdown table padded the way Prettier pads it (first column left, the
// rest right-aligned), so the generated block passes the format check as is.
function table(head, body) {
  const cells = [head, ...body].map((r) => r.map(String));
  const width = head.map((_, i) =>
    Math.max(3, ...cells.map((r) => r[i].length)),
  );
  const row = (r) =>
    "| " +
    r
      .map((v, i) => (i === 0 ? v.padEnd(width[i]) : v.padStart(width[i])))
      .join(" | ") +
    " |";
  const rule =
    "| " +
    width
      .map((w, i) => (i === 0 ? "-".repeat(w) : "-".repeat(w - 1) + ":"))
      .join(" | ") +
    " |";
  return [row(cells[0]), rule, ...cells.slice(1).map(row)];
}

function writeSummary(readmePath, block) {
  let text = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
  const s = text.indexOf(START);
  const e = text.indexOf(END);
  if (s !== -1 && e > s)
    text = text.slice(0, s) + block + text.slice(e + END.length);
  else text = block + "\n\n" + text;
  writeFileSync(readmePath, text);
}

function parseTsv(text) {
  const map = new Map();
  for (const line of text.split("\n").slice(1)) {
    if (!line) continue;
    const [path, cls] = line.split("\t");
    map.set(path, cls);
  }
  return map;
}

export function run(argv, cwd = process.cwd(), log = console.log) {
  const check = argv.includes("--check");
  const packDir = argv.find((a) => !a.startsWith("--"));
  if (!packDir) {
    log("usage: node scripts/pack-inventory.mjs <pack-dir> [--check]");
    return 2;
  }
  const { words, rules } = loadRules(packDir, cwd);
  const paths = listMentions(words, packDir, cwd);
  const { rows, unclassified } = classify(paths, rules, packDir);
  if (unclassified.length) {
    log(`${unclassified.length} unclassified file(s):`);
    for (const p of unclassified) log(`  ${p}`);
    return 1;
  }
  const tsv = toTsv(rows);
  const tsvPath = join(cwd, packDir, "split", "inventory.tsv");
  if (check) {
    const old = existsSync(tsvPath) ? readFileSync(tsvPath, "utf8") : "";
    if (old === tsv) {
      log(`inventory up to date: ${rows.length} files, 0 unclassified`);
      return 0;
    }
    const a = parseTsv(old);
    const b = parseTsv(tsv);
    log("inventory is stale; run: node scripts/pack-inventory.mjs " + packDir);
    for (const p of [...b.keys()].filter((p) => !a.has(p)))
      log(`  missing from list: ${p}`);
    for (const p of [...a.keys()].filter((p) => !b.has(p)))
      log(`  no longer mentions: ${p}`);
    for (const p of [...b.keys()].filter(
      (p) => a.has(p) && a.get(p) !== b.get(p),
    )) {
      log(`  class changed: ${p} (${a.get(p)} -> ${b.get(p)})`);
    }
    if (
      a.size === b.size &&
      [...a.keys()].every((p) => b.has(p) && a.get(p) === b.get(p))
    ) {
      log("  (notes differ only)");
    }
    return 1;
  }
  mkdirSync(join(cwd, packDir, "split"), { recursive: true });
  writeFileSync(tsvPath, tsv);
  writeSummary(join(cwd, packDir, "split", "README.md"), summary(rows));
  log(
    `wrote ${rows.length} rows to ${join(packDir, "split", "inventory.tsv")}`,
  );
  return 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)
) {
  process.exit(run(process.argv.slice(2)));
}
