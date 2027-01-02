// PreToolUse(Edit|Write|MultiEdit|NotebookEdit|Bash): refuse writes outside this
// repository. Enforcement for the standing repo-scope rule in ~/.claude/CLAUDE.md,
// ported from a sibling project, where an agent once modified/deleted 21 files
// in a sibling checkout, committed and merged them. Reading another repo stays
// allowed; writing does not.
//
// What is in scope:
//   - the project directory, and any git worktree of THIS repo wherever the harness
//     put it (matched by a shared --git-common-dir, not by path shape, so subagent
//     worktree isolation keeps working)
//   - temp dirs (the session scratchpad) and ~/.claude (memory, settings, skills)
// Everything else — notably the sibling checkouts (the component library checkout, which
// publishes the brand-ui packages Atlas consumes) — is out of scope from THIS tree.
//
// Coverage is asymmetric on purpose. Edit/Write/NotebookEdit carry one explicit
// path each and are fenced exactly. Bash is shell text, so this checks three shapes
// that actually caused or could cause the incident — `git -C <outside> <mutator>`,
// `cd <outside>` alongside a mutator, and rm/mv/cp/tee/sed -i on an outside
// absolute path — and nothing more. It is a fence against drift, not a sandbox: a
// determined command (eval, a script, $HOME expansion) walks past it. The real
// guarantee is the Edit/Write arm.
//
// exit 2 = block, with the reason on stderr for the agent to read.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let data;
try {
  data = JSON.parse(fs.readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}

const toolName = data?.tool_name ?? "";
const input = data?.tool_input ?? {};
const projectDir = path.resolve(
  process.env.CLAUDE_PROJECT_DIR || process.cwd(),
);

/** Resolve as far as the filesystem allows, so /tmp vs /private/tmp can't split a
 *  comparison, and a not-yet-created file still resolves through its real parent. */
function realish(p) {
  const abs = path.resolve(projectDir, p);
  let probe = abs;
  for (;;) {
    try {
      return path.resolve(fs.realpathSync(probe), path.relative(probe, abs));
    } catch {
      const up = path.dirname(probe);
      if (up === probe) return abs;
      probe = up;
    }
  }
}

function inside(child, parent) {
  return child === parent || child.startsWith(parent + path.sep);
}

function gitCommonDir(dir) {
  try {
    return execFileSync(
      "git",
      ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
  } catch {
    return "";
  }
}

const ALLOWED_ROOTS = [
  realish(projectDir),
  realish(os.tmpdir()),
  realish("/tmp"),
  realish("/private/tmp"),
  realish("/var/folders"),
  realish(path.join(os.homedir(), ".claude")),
].filter(Boolean);

let ownCommonDir; // computed lazily — one git spawn per session at most
const DEVICES = /^\/dev\/(null|stdout|stderr|tty)$/; // output thrown away or printed, no file
function isInScope(target) {
  if (DEVICES.test(target)) return true;
  const resolved = realish(target);
  if (ALLOWED_ROOTS.some((root) => inside(resolved, root))) return true;
  // A worktree of this repo shares its --git-common-dir, regardless of where it lives.
  ownCommonDir ??= gitCommonDir(projectDir);
  if (!ownCommonDir) return false;
  const dir =
    fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()
      ? resolved
      : path.dirname(resolved);
  return gitCommonDir(dir) === ownCommonDir;
}

function block(what, target) {
  process.stderr.write(
    `BLOCKED — ${what} writes outside this repository: ${target}\n` +
      `Repo scope is a hard rule (~/.claude/CLAUDE.md). ` +
      `Reading another checkout is fine; writing to one is not. A change another repo needs ` +
      `goes into the report as a flagged follow-up or a handoff prompt — never as an edit ` +
      `from this tree.\n`,
  );
  process.exit(2);
}

// ---- Edit / Write / NotebookEdit: one explicit path, fenced exactly ----------
if (toolName !== "Bash") {
  const target = input.file_path ?? input.notebook_path ?? input.path;
  if (typeof target === "string" && target && !isInScope(target))
    block(toolName, target);
  process.exit(0);
}

// ---- Bash: the three shapes that reach outside with intent ------------------
const cmd = typeof input.command === "string" ? input.command : "";
if (!cmd) process.exit(0);

// The value-taking flags are listed explicitly: a generic `-\S+\s+` skipper stops at
// the VALUE of `-C <path>`, so `git -C <path> commit` reads as non-mutating. That was
// the exact shape of the incident this hook exists for.
const GIT_MUTATOR =
  /\bgit\s+(?:(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path)\s+\S+\s+|-{1,2}[\w-]+(?:=\S+)?\s+)*(add|commit|merge|push|rebase|reset|restore|checkout|switch|rm|mv|apply|am|cherry-pick|revert|stash|tag|clean|worktree|branch|filter-branch)\b/;
const FS_MUTATOR =
  /(^|[\s;&|(])(rm|rmdir|mv|cp|tee|truncate|dd|chmod|chown|ln|mkdir|touch)\b|\bsed\b[^|;&\n]*\s-i\b/;
const mutates = GIT_MUTATOR.test(cmd) || FS_MUTATOR.test(cmd);

// 1. `git -C <path> <mutating subcommand>`
for (const m of cmd.matchAll(
  /\bgit\s+(?:-c\s+\S+\s+)*-C\s+('([^']*)'|"([^"]*)"|(\S+))/g,
)) {
  const target = m[2] ?? m[3] ?? m[4];
  if (!target) continue;
  const rest = cmd.slice(m.index);
  if (GIT_MUTATOR.test(rest) && !isInScope(target)) block("git -C", target);
}

// 2. `cd <absolute path>` in a command that also mutates something
for (const m of cmd.matchAll(
  /(?:^|[\s;&|(])cd\s+('(\/[^']*)'|"(\/[^"]*)"|(\/[^\s;&|)]+))/g,
)) {
  const target = m[2] ?? m[3] ?? m[4];
  if (target && mutates && !isInScope(target)) block("cd + mutation", target);
}

// 3. A mutating command carrying an absolute path argument. Only the shapes where
//    an absolute path is unambiguously a write target — a plain `cp /elsewhere/x .`
//    reads from outside, which is allowed, so cp/mv/ln check their LAST path only.
const ABS = /(?:^|[\s'"=><])(\/[^\s'";|&<>()]+)/g;
for (const segment of cmd.split(/[;&|\n]+/)) {
  const seg = segment.trim();
  if (!seg) continue;
  const paths = [...seg.matchAll(ABS)].map((m) => m[1]);
  if (paths.length === 0) continue;

  const allArgs =
    /^(rm|rmdir|truncate|dd|chmod|chown|mkdir|touch)\b/.test(seg) ||
    /\bsed\b.*\s-i\b/.test(seg);
  const destOnly =
    /^(mv|cp|ln|install|tee)\b/.test(seg) || /[^>]>{1,2}\s*\//.test(seg);
  if (!allArgs && !destOnly) continue;

  // For the copy/move/redirect family the destination is the FINAL argument, and only
  // that one is a write. Taking "the last absolute path" instead would block
  // `cp /elsewhere/logo.png resources/` — a read of the source, which is allowed.
  const lastArg =
    seg
      .split(/\s+/)
      .pop()
      ?.replace(/^['"]|['"]$/g, "") ?? "";
  const suspects = allArgs ? paths : lastArg.startsWith("/") ? [lastArg] : [];
  for (const target of suspects) {
    if (!isInScope(target)) block(seg.split(/\s+/)[0], target);
  }
}

process.exit(0);
