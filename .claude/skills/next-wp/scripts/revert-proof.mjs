#!/usr/bin/env node
// Fail-without-fix proof for the next-wp reviewer, without touching the implementer's tree.
// It checks out the head in a throwaway detached worktree, runs the branch's Node test files,
// then puts every changed NON-test file back to the base (files the branch added are
// removed) and runs the same tests again. A new test is proven when it passes at the head
// and fails with the fix reverted. A reverted run that cannot even load (missing module or
// export) is "inconclusive": the test failed for the wrong reason.
//   node .claude/skills/next-wp/scripts/revert-proof.mjs --base <sha> [--head <ref>] [-C <dir>] [--json] [-- <test files>]
// Without explicit files it runs every Node test file the branch added or changed. Browser
// tests (tests/*.mjs), the hosted walk and the DB integration suites (scripts/integration/)
// need a running server or database and are listed, not run.
// Dependencies: the head's node_modules comes from the reviewed worktree or the main checkout
// when its recorded lockfile equals the head's pnpm-lock.yaml, else from an offline install
// into the scratch tree, else every verdict is "inconclusive" (see revert-proof-deps.mjs).
// Exit 1 when any added test is not proven.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isTestFile } from "../../../hooks/lib/test-weakening.mjs";
import { chooseDependencies } from "./revert-proof-deps.mjs";

const args = process.argv.slice(2);
const dash = args.indexOf("--");
const own = dash === -1 ? args : args.slice(0, dash);
const option = (name) =>
  own.includes(name) ? own[own.indexOf(name) + 1] : undefined;
const cwd = path.resolve(option("-C") ?? process.cwd());
const base = option("--base");
if (!base) {
  console.error(
    "usage: revert-proof.mjs --base <sha> [--head <ref>] [-C <dir>]",
  );
  process.exit(2);
}
const git = (dir, ...rest) =>
  execFileSync("git", rest, {
    cwd: dir,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  }).trim();
const head = git(cwd, "rev-parse", option("--head") ?? "HEAD");
const mainCheckout = path.dirname(
  path.resolve(cwd, git(cwd, "rev-parse", "--git-common-dir")),
);

const changed = git(cwd, "diff", "--name-status", "--no-renames", base, head)
  .split("\n")
  .filter(Boolean)
  .map((line) => line.split("\t"));
const nodeTest = (file) =>
  /\.test\.[cm]?js$/.test(file) &&
  !/^(tests|scripts\/integration)\//.test(file);
const requested = dash === -1 ? null : args.slice(dash + 1);
const testFiles =
  requested ??
  changed
    .filter(([status, file]) => status !== "D" && nodeTest(file))
    .map(([, file]) => file);
const manual = changed
  .filter(
    ([status, file]) => status !== "D" && isTestFile(file) && !nodeTest(file),
  )
  .map(([, file]) => file);
const fixFiles = changed.filter(([, file]) => !isTestFile(file));

const TITLE = /\b(?:it|test)\s*\(\s*(['"`])((?:(?!\1).)+)\1/g;
const titlesAt = (ref, file) => {
  try {
    return new Set(
      [...git(cwd, "show", `${ref}:${file}`).matchAll(TITLE)].map((m) => m[2]),
    );
  } catch {
    return new Set();
  }
};

function runTests(dir, file) {
  const loader = path.join(dir, "scripts/register-css-test-loader.mjs");
  const node = [
    ...(fs.existsSync(loader) && file.startsWith("scripts/")
      ? ["--import", "./scripts/register-css-test-loader.mjs"]
      : []),
    "--test",
    "--test-reporter=tap",
    file,
  ];
  const res = spawnSync(process.execPath, node, {
    cwd: dir,
    encoding: "utf8",
    timeout: 600_000,
    maxBuffer: 1 << 28,
  });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  const results = new Map();
  for (const match of output.matchAll(
    /^\s*(not )?ok \d+ - (.+?)(?:\s+#.*)?$/gm,
  ))
    results.set(match[2].replace(/\\#/g, "#").trim(), !match[1]);
  const loadError =
    /ERR_MODULE_NOT_FOUND|Cannot find module|does not provide an export named|SyntaxError/.test(
      output,
    );
  return { code: res.status, results, loadError };
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "revert-proof-"));
const tree = path.join(scratch, "tree");
const report = {
  base,
  head,
  fixFiles: fixFiles.map(([, f]) => f),
  manual,
  dependencies: { source: "none" },
  tests: [],
};
class NoDependencies extends Error {}
// A copy-on-write clone (APFS, about 20 s for 800 MB, no extra disk) rather than a symlink:
// tests that check where a package resolves reject a path outside the tree. A symlink is the
// fallback when the clone fails.
function linkNodeModules(from, to) {
  const clone = spawnSync("cp", ["-cR", from, to], { stdio: "ignore" });
  if (clone.status === 0) return;
  fs.rmSync(to, { recursive: true, force: true });
  fs.symlinkSync(from, to);
}
try {
  git(cwd, "worktree", "add", "--quiet", "--detach", tree, head);
  if (fs.existsSync(path.join(mainCheckout, ".managed")))
    fs.symlinkSync(
      path.join(mainCheckout, ".managed"),
      path.join(tree, ".managed"),
    );
  const deps = chooseDependencies({
    tree,
    candidates: [...new Set([cwd, mainCheckout])].map((dir) => ({
      source: dir === cwd ? "worktree" : "main",
      dir,
    })),
  });
  report.dependencies = {
    source: deps.source,
    ...(deps.reason ? { reason: deps.reason } : {}),
  };
  if (deps.dir) linkNodeModules(deps.dir, path.join(tree, "node_modules"));

  if (deps.source === "none") {
    for (const file of testFiles) {
      const old = titlesAt(base, file);
      const added = [...titlesAt(head, file)].filter((t) => !old.has(t));
      for (const title of added.length
        ? added
        : ["(no new test titles; whole file)"])
        report.tests.push({
          file,
          title,
          verdict: "inconclusive",
          reason: deps.reason,
        });
    }
    throw new NoDependencies();
  }
  const atHead = new Map(testFiles.map((file) => [file, runTests(tree, file)]));
  for (const [status, file] of fixFiles) {
    if (status === "A") fs.rmSync(path.join(tree, file), { force: true });
    else git(tree, "checkout", base, "--", file);
  }
  const reverted = new Map(
    testFiles.map((file) => [file, runTests(tree, file)]),
  );

  for (const file of testFiles) {
    const old = titlesAt(base, file);
    const added = [...titlesAt(head, file)].filter((title) => !old.has(title));
    const h = atHead.get(file);
    const r = reverted.get(file);
    for (const title of added) {
      let verdict;
      if (h.results.get(title) !== true) verdict = "fails-at-head";
      else if (r.results.get(title) === false) verdict = "proven";
      else if (r.loadError && !r.results.has(title)) verdict = "inconclusive";
      else if (r.results.get(title) === true) verdict = "passes-without-fix";
      else verdict = "inconclusive";
      report.tests.push({ file, title, verdict });
    }
    if (!added.length)
      report.tests.push({
        file,
        title: "(no new test titles; whole file)",
        verdict:
          h.code === 0 && r.code !== 0 && !r.loadError
            ? "proven"
            : h.code !== 0
              ? "fails-at-head"
              : r.code === 0
                ? "passes-without-fix"
                : "inconclusive",
      });
  }
} catch (error) {
  if (!(error instanceof NoDependencies)) throw error;
} finally {
  try {
    git(cwd, "worktree", "remove", "--force", tree);
  } catch {
    // already gone
  }
  fs.rmSync(scratch, { recursive: true, force: true });
}

if (own.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(
    `revert-proof ${base.slice(0, 10)}..${head.slice(0, 10)}: reverted ${report.fixFiles.length} non-test file(s)`,
  );
  console.log(
    `  dependencies: ${report.dependencies.source}${report.dependencies.reason ? ` (${report.dependencies.reason})` : ""}`,
  );
  if (!report.tests.length) console.log("  no Node test files to run");
  for (const test of report.tests)
    console.log(`  ${test.verdict.padEnd(18)} ${test.file}: ${test.title}`);
  if (manual.length)
    console.log(
      `\nNot run here (browser or walk; prove by hand): ${manual.join(", ")}`,
    );
}
process.exitCode = report.tests.some((test) => test.verdict !== "proven")
  ? 1
  : 0;
