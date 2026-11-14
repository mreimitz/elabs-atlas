// PostToolUse(Edit|Write|MultiEdit): run Prettier on the edited file, but only when
// that keeps the diff honest. The codebase was formatted once on 2026-10-03 and
// `pnpm format:check` is a CI gate, but a file that drifted since must not be
// reformatted wholesale because one line changed. The rule:
//   - a new, untracked file is formatted;
//   - a tracked file is formatted only if its committed version was already clean.
// User data (workspace/, catalog/, YAML fixtures) is never touched: YAML is the
// source of truth and its comments and layout are part of the document.
// Never blocks. Any missing binary or formatter error exits 0; review catches drift.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

let data;
try {
  data = JSON.parse(fs.readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}

const file = data?.tool_input?.file_path ?? data?.tool_input?.path ?? "";
if (typeof file !== "string" || !file) process.exit(0);
if (!/\.(ts|tsx|js|jsx|mjs|cjs|json|css|md)$/.test(file)) process.exit(0);

const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const abs = path.resolve(root, file);
if (!abs.startsWith(root + path.sep)) process.exit(0); // never format outside the project
if (!fs.existsSync(abs)) process.exit(0);

const rel = path.relative(root, abs).split(path.sep).join("/");
const PROTECTED =
  /^(workspace|catalog|planning|scripts\/fixtures|schema|\.worktrees|\.evidence|node_modules|dist)\//;
if (PROTECTED.test(rel)) process.exit(0);

const prettier = path.join(root, "node_modules", ".bin", "prettier");
if (!fs.existsSync(prettier)) process.exit(0);

function committedVersion() {
  const res = spawnSync("git", ["-C", root, "show", `HEAD:${rel}`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 16 * 1024 * 1024,
  });
  return res.status === 0 ? res.stdout : null;
}

const committed = committedVersion();
if (committed !== null) {
  const check = spawnSync(prettier, ["--check", "--stdin-filepath", abs], {
    input: committed,
    stdio: ["pipe", "ignore", "ignore"],
    timeout: 10_000,
  });
  if (check.status !== 0) process.exit(0); // legacy file: leave its formatting alone
}

try {
  execFileSync(prettier, ["--write", "--log-level", "silent", abs], {
    stdio: "ignore",
    timeout: 10_000,
  });
} catch {
  // a formatter failure is review's job to surface, not this hook's
}
process.exit(0);
