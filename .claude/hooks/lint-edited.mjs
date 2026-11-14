// PostToolUse(Edit|Write|MultiEdit): run ESLint on the edited code file and tell Claude
// about lint errors right away, so they are fixed in the same turn instead of surfacing
// later in `pnpm lint` or CI. The rule:
//   - report only: the file is never written (no --fix), so the editor is never surprised;
//   - errors only (--quiet): warnings do not fail `pnpm lint`, so they are not nagged about;
//   - code files only (.ts .tsx .js .jsx .mjs .cjs); Markdown, YAML and JSON are skipped;
//   - a subagent worktree under .claude/worktrees/ is linted with its own checkout's config,
//     because the main config ignores that folder;
//   - user data and generated paths are skipped, same list as format-edited.mjs.
// Exit code 2 is how a PostToolUse hook gets its stderr in front of Claude. Everything else
// (clean file, missing eslint, config crash, timeout) exits 0: tooling trouble never blocks work.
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
if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(file)) process.exit(0);

const real = (p) => fs.realpathSync(p);
let root;
let abs;
try {
  root = real(path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd()));
  abs = real(path.resolve(root, file));
} catch {
  process.exit(0); // missing file or project dir
}
if (!abs.startsWith(root + path.sep)) process.exit(0); // never lint outside the project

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
let lintRoot;
try {
  lintRoot = real(top.stdout.trim());
} catch {
  process.exit(0);
}
const worktrees = path.join(root, ".claude", "worktrees") + path.sep;
if (lintRoot !== root && !lintRoot.startsWith(worktrees)) process.exit(0);

const rel = path.relative(lintRoot, abs).split(path.sep).join("/");
const PROTECTED =
  /^(workspace|catalog|planning|scripts\/fixtures|schema|\.worktrees|\.evidence|node_modules|dist)\//;
if (PROTECTED.test(rel)) process.exit(0);

const bin = path.join("node_modules", ".bin", "eslint");
const eslint = [path.join(lintRoot, bin), path.join(root, bin)].find((p) =>
  fs.existsSync(p),
);
if (!eslint) process.exit(0);

const res = spawnSync(
  eslint,
  ["--quiet", "--no-warn-ignored", "--format", "stylish", abs],
  {
    cwd: lintRoot,
    encoding: "utf8",
    timeout: 20_000,
    maxBuffer: 4 * 1024 * 1024,
  },
);
if (res.error || res.status !== 1) process.exit(0); // clean, crash, timeout or spawn failure

const lines = (res.stdout || "").trim().split("\n");
const shown = lines.slice(0, 40);
if (lines.length > shown.length)
  shown.push(`... ${lines.length - shown.length} more lines`);
process.stderr.write(
  `ESLint errors in ${rel} (fix before moving on):\n${shown.join("\n")}\n`,
);
process.exit(2);
