// PostToolUse(Edit|Write|MultiEdit): typecheck the edited TypeScript file's checkout and tell
// Claude about type errors in that file right away, instead of at the end of `pnpm gate` or in
// CI (owner decision 2026-10-24). The rule:
//   - .ts and .tsx only; the project's tsconfig does not check JavaScript;
//   - report only errors located in the edited file: a multi-file change is often mid-way, and
//     errors elsewhere surface in the gate;
//   - incremental (`tsc --noEmit --incremental`) with its own build-info file next to the gate's
//     cache, so a running gate and this hook never write the same file;
//   - a subagent worktree under .claude/worktrees/ is checked with its own checkout's tsconfig
//     and tsc; a worktree without node_modules is skipped (nothing would resolve);
//   - user data and generated paths are skipped, same list as lint-edited.mjs.
// ATLAS_TYPECHECK_PROJECT overrides the tsconfig (tests only).
// Exit code 2 is how a PostToolUse hook gets its stderr in front of Claude. Everything else
// (clean file, missing tsc, crash, timeout) exits 0: tooling trouble never blocks work.
import { spawnSync } from "node:child_process";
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
if (!/\.tsx?$/.test(file)) process.exit(0);

const real = (p) => fs.realpathSync(p);
let root;
let abs;
try {
  root = real(path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd()));
  abs = real(path.resolve(root, file));
} catch {
  process.exit(0); // missing file or project dir
}
if (!abs.startsWith(root + path.sep)) process.exit(0); // never check outside the project

// The edited file's own checkout: the project itself or a worktree inside it.
const top = spawnSync(
  "git",
  ["-C", path.dirname(abs), "rev-parse", "--show-toplevel"],
  {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 5_000,
  },
);
if (top.status !== 0 || !top.stdout.trim()) process.exit(0);
let checkRoot;
try {
  checkRoot = real(top.stdout.trim());
} catch {
  process.exit(0);
}
const worktrees = path.join(root, ".claude", "worktrees") + path.sep;
if (checkRoot !== root && !checkRoot.startsWith(worktrees)) process.exit(0);

const rel = path.relative(checkRoot, abs).split(path.sep).join("/");
const PROTECTED =
  /^(workspace|catalog|planning|scripts\/fixtures|schema|\.worktrees|\.evidence|node_modules|dist)\//;
if (PROTECTED.test(rel)) process.exit(0);

const tsc = path.join(checkRoot, "node_modules", ".bin", "tsc");
if (!fs.existsSync(tsc)) process.exit(0);

const project =
  process.env.ATLAS_TYPECHECK_PROJECT || path.join(checkRoot, "tsconfig.json");
if (!fs.existsSync(project)) process.exit(0);
const cache = path.join(checkRoot, "node_modules", ".cache", "atlas-gate");
try {
  fs.mkdirSync(cache, { recursive: true });
} catch {
  process.exit(0);
}
const buildInfo = process.env.ATLAS_TYPECHECK_PROJECT
  ? path.join(path.dirname(project), "hook.tsbuildinfo")
  : path.join(cache, "typecheck-hook.tsbuildinfo");

const res = spawnSync(
  tsc,
  [
    "--noEmit",
    "--incremental",
    "--tsBuildInfoFile",
    buildInfo,
    "--pretty",
    "false",
    "-p",
    project,
  ],
  {
    cwd: checkRoot,
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  },
);
if (res.error || res.status === 0) process.exit(0); // clean, crash, timeout or spawn failure

// tsc prints `path(line,col): error TSnnnn: message`, continuation lines indented.
const mine = [];
let keep = false;
for (const line of (res.stdout || "").split("\n")) {
  if (/^\S.*\(\d+,\d+\): error TS\d+:/.test(line)) {
    const where = line.slice(0, line.indexOf("("));
    let hit = false;
    try {
      hit = real(path.resolve(checkRoot, where)) === abs;
    } catch {
      hit = false;
    }
    keep = hit;
    if (keep) mine.push(line);
  } else if (keep && /^\s/.test(line)) mine.push(line);
  else keep = false;
}
if (!mine.length) process.exit(0);

const shown = mine.slice(0, 40);
if (mine.length > shown.length)
  shown.push(`... ${mine.length - shown.length} more lines`);
process.stderr.write(
  `TypeScript errors in ${rel} (fix before moving on):\n${shown.join("\n")}\n`,
);
process.exit(2);
