#!/usr/bin/env node
// Read-only: audit a branch's test changes for weakening, for the next-wp reviewer.
// For every test or walk file the branch changed (against the base), it compares the file
// at the base with the file at the head: fewer assertions, new skip/only/todo markers,
// wider timeouts, tolerances or retries, and deleted test files. It also lists the test
// titles the branch added, which revert-proof.mjs then has to see fail without the fix.
//   node .claude/skills/next-wp/scripts/test-audit.mjs --base <sha> [--head <ref>] [-C <dir>] [--json]
// Exit 1 when it finds a weakening, so a reviewer cannot miss it.
import { execFileSync } from "node:child_process";
import {
  isTestFile,
  isWalkFile,
  weakenings,
} from "../../../hooks/lib/test-weakening.mjs";

const args = process.argv.slice(2);
const option = (name) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const cwd = option("-C") ?? process.cwd();
const base = option("--base");
const head = option("--head") ?? "HEAD";
if (!base) {
  console.error("usage: test-audit.mjs --base <sha> [--head <ref>] [-C <dir>]");
  process.exit(2);
}

const git = (...rest) =>
  execFileSync("git", rest, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
const show = (ref, file) => {
  try {
    return git("show", `${ref}:${file}`);
  } catch {
    return null;
  }
};

const TITLE = /\b(?:it|test|describe)\s*\(\s*(['"`])((?:(?!\1).)+)\1/g;
const titles = (text) =>
  new Set([...(text ?? "").matchAll(TITLE)].map((match) => match[2]));

const report = { base, head, files: [], weakened: [], addedTests: [] };
const entries = git("diff", "--name-status", "--no-renames", base, head)
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => line.split("\t"));

for (const [status, file] of entries) {
  if (!isTestFile(file)) continue;
  const before = show(base, file);
  const after = show(head, file);
  const entry = { file, status, walk: isWalkFile(file), findings: [] };
  if (status === "D") entry.findings.push("test file deleted");
  else if (before !== null) entry.findings.push(...weakenings(before, after));
  const old = titles(before);
  const added = [...titles(after)].filter((title) => !old.has(title));
  if (status !== "D" && added.length)
    report.addedTests.push({ file, titles: added });
  report.files.push(entry);
  if (entry.findings.length) report.weakened.push(entry);
}

if (args.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(
    `test-audit ${base.slice(0, 10)}..${head}: ${report.files.length} test file(s) changed`,
  );
  for (const entry of report.files)
    console.log(
      `  ${entry.findings.length ? "WEAKENED" : "ok      "} ${entry.status} ${entry.file}` +
        (entry.walk ? " (walk)" : "") +
        (entry.findings.length ? ` — ${entry.findings.join("; ")}` : ""),
    );
  console.log(`\nAdded test titles (each must fail without the fix):`);
  if (!report.addedTests.length) console.log("  none");
  for (const { file, titles: list } of report.addedTests)
    for (const title of list) console.log(`  ${file}: ${title}`);
}
process.exitCode = report.weakened.length ? 1 : 0;
