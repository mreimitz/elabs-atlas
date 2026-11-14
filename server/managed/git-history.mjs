/**
 * Reads the committed versions of one local file for the --include-history
 * option of the operator import (DG-74, owner decision 2026-10-10). It is pure:
 * it never spawns a process and never touches the filesystem. The caller (the
 * operator CLI) injects `runGit(args, {cwd, maxBytes, ceiling?})`, which must
 * execute git without a shell from an argument array, with the environment of
 * `gitHistoryEnv(env, ceiling)`, and resolve to
 * `{code, stdout: Buffer, overflow?: boolean}`; and `probe`, with
 * `realpath(path)` (the real path, or null) and `entry(path)` (`"absent"`,
 * `"empty"` for an empty regular file, or `"present"`, never following a
 * symlink).
 *
 * The repository must be confined: its work tree, git directory and common
 * directory all resolve inside --root (or, when --root lies inside a work
 * tree, inside that work tree), and it may have no alternates, grafts or
 * shallow file, so objects can never come from another repository.
 *
 * Every invocation uses fixed arguments and fixed format strings; file paths
 * are passed after `--` with literal pathspecs. Commit messages are never
 * requested. Author names, e-mail addresses and file contents are returned as
 * data. Versions that cannot be brought over are returned with an
 * `unavailable` reason instead of bytes, never dropped.
 *
 * No server module imports this file; only the operator CLI does.
 */
import { resolve as resolvePath } from "node:path";

export const GIT_HISTORY_LIMITS = Object.freeze({
  maxListedVersions: 5000,
  maxImportedVersions: 1000,
  maxVersionBytes: 2000000,
  maxLogBytes: 16 * 1024 * 1024,
  maxIdentityBytes: 256,
});
/** Global options placed before every git subcommand. */
export const GIT_BASE_ARGS = Object.freeze([
  "--no-pager",
  "--literal-pathspecs",
  "--no-replace-objects",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.quotePath=false",
  "-c",
  "log.showSignature=false",
  "-c",
  "protocol.allow=never",
  "-c",
  "safe.bareRepository=explicit",
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "diff.external=",
]);
const LOG_FORMAT = "--format=%H%x00%an%x00%ae%x00%aI%x00%cI";
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ISO =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
export const GIT_UNAVAILABLE_REASONS = Object.freeze([
  "rename-not-followed",
  "deleted",
  "not-a-file",
  "too-large",
  "unreadable",
  "outside-root",
  "invalid-path",
  "version-limit",
]);

export class GitHistoryError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/**
 * Only PATH and HOME survive; every GIT_* variable that could redirect the
 * repository, object store, index or configuration is dropped. System
 * configuration and interactive prompts are disabled.
 */
export function gitHistoryEnv(env = {}, ceiling) {
  const out = {
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_NO_LAZY_FETCH: "1",
    // Overrides any per-protocol `protocol.<name>.allow` in the repository's own
    // config, which `protocol.allow=never` alone does not: no transport runs.
    GIT_ALLOW_PROTOCOL: "none",
    LC_ALL: "C",
    LANG: "C",
  };
  if (typeof env.PATH === "string") out.PATH = env.PATH;
  if (typeof env.HOME === "string") out.HOME = env.HOME;
  // Repository discovery may not climb into or above this directory.
  if (typeof ceiling === "string" && ceiling.startsWith("/"))
    out.GIT_CEILING_DIRECTORIES = ceiling;
  return out;
}

const decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/**
 * Bounded by UTF-8 bytes, cut on a code point boundary. NUL is dropped and
 * terminal and bidi controls (C0, DEL, C1, U+061C, U+200E/F, U+2028-U+202E,
 * U+2066-U+2069) become visible `\uXXXX` text, exactly as the import service
 * stores them; otherwise kept as recorded.
 */
export function boundedIdentity(value) {
  let out = typeof value === "string" ? value : "";
  out = out.replaceAll("\u0000", "");
  if (!out.isWellFormed()) out = out.toWellFormed();
  out = out.replace(
    // eslint-disable-next-line no-control-regex -- exactly the controls being escaped.
    /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (ch) => `\\u${ch.codePointAt(0).toString(16).padStart(4, "0")}`,
  );
  if (Buffer.byteLength(out) <= GIT_HISTORY_LIMITS.maxIdentityBytes) return out;
  const chars = [...out];
  while (
    chars.length &&
    Buffer.byteLength(chars.join("")) > GIT_HISTORY_LIMITS.maxIdentityBytes
  )
    chars.pop();
  return chars.join("");
}

/**
 * Parses `git log -z --name-only --format=%H%x00%an%x00%ae%x00%aI%x00%cI`
 * output (newest first). Each record is five NUL-terminated fields, then an
 * optional "\n<path>" token. Paths are raw bytes (no quoting); a path that is
 * not exact UTF-8 is reported as null with pathInvalid set.
 */
export function parseFollowLog(stdout) {
  const buffer = Buffer.from(stdout),
    tokens = [];
  for (let start = 0; start < buffer.length;) {
    const end = buffer.indexOf(0, start);
    if (end === -1) {
      tokens.push(buffer.subarray(start));
      break;
    }
    tokens.push(buffer.subarray(start, end));
    start = end + 1;
  }
  const entries = [];
  let i = 0;
  const text = (b) => decoder.decode(b);
  while (i < tokens.length) {
    const head = text(tokens[i]);
    if (head === "" || head === "\n") {
      i++;
      continue;
    }
    const commit = head.replace(/^\n/, "");
    if (!COMMIT.test(commit) || i + 4 >= tokens.length)
      throw new GitHistoryError("git-output-invalid");
    const authoredAt = text(tokens[i + 3]),
      committedAt = text(tokens[i + 4]);
    if (!ISO.test(authoredAt) || !ISO.test(committedAt))
      throw new GitHistoryError("git-output-invalid");
    const entry = {
      commit,
      authorName: boundedIdentity(text(tokens[i + 1])),
      authorEmail: boundedIdentity(text(tokens[i + 2])),
      authoredAt,
      committedAt,
      path: null,
    };
    i += 5;
    // The file list follows the format after a newline; --follow names one path.
    const next = tokens[i];
    if (next && next.length > 1 && next[0] === 0x0a) {
      const raw = next.subarray(1);
      try {
        entry.path = strict.decode(raw);
      } catch {
        entry.pathInvalid = true;
      }
      i++;
      while (
        i < tokens.length &&
        tokens[i].length &&
        !COMMIT.test(text(tokens[i]).replace(/^\n/, ""))
      )
        i++;
    }
    entries.push(entry);
  }
  return entries;
}

/** Parses one `git ls-tree -l -z` record: `<mode> <type> <oid> <size>\t<path>`. */
export function parseLsTree(stdout) {
  const value = Buffer.from(stdout).toString("latin1");
  if (!value.length) return null;
  const match = /^([0-7]{6}) ([a-z]+) ([0-9a-f]{40,64}) +(-|\d+)\t/.exec(value);
  if (!match) throw new GitHistoryError("git-output-invalid");
  return {
    mode: match[1],
    type: match[2],
    oid: match[3],
    size: match[4] === "-" ? null : Number(match[4]),
  };
}

const firstLine = (stdout) =>
  Buffer.from(stdout).toString("utf8").replace(/\n$/, "");
const insidePrefix = (path, prefix) => prefix === "" || path.startsWith(prefix);
/** `child` is `parent` or below it; both are absolute real paths. */
const within = (child, parent) =>
  child === parent ||
  child.startsWith(parent.endsWith("/") ? parent : `${parent}/`);
const parentOf = (path) => {
  const trimmed = path.replace(/\/+$/, "");
  const cut = trimmed.lastIndexOf("/");
  return cut <= 0 ? "/" : trimmed.slice(0, cut);
};

/** A repository-relative path git reported is acceptable provenance. */
export function safeRepositoryPath(path) {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    Buffer.byteLength(path) <= 1024 &&
    path.isWellFormed() &&
    ![...path].some((ch) => ch.codePointAt(0) < 32 || ch === "\u007f") &&
    !path.includes("\\") &&
    !path.startsWith("/") &&
    path.split("/").every((s) => s !== "" && s !== "." && s !== "..")
  );
}

/**
 * Committed history of one file, oldest first. `fileDir` and `basename` name
 * the real (symlink-resolved) file the CLI already proved is a regular file
 * inside `rootReal`. `budget.bytes` is the shared remaining byte allowance of
 * the run; exhausting it throws `capacity-exceeded`.
 *
 * Status: `read` (versions follow), `not-in-repository`, `untracked`,
 * `too-long` (more than maxListedVersions commits) or `unreadable`.
 */
export async function readFileHistory({
  runGit,
  rootReal,
  fileDir,
  basename,
  budget,
  probe,
  limits = GIT_HISTORY_LIMITS,
}) {
  if (
    !probe ||
    typeof probe.realpath !== "function" ||
    typeof probe.entry !== "function"
  )
    throw new GitHistoryError("probe-required");
  const none = (status) => ({ source: "git", status, versions: [] });
  // The repository that contains --root, if any, bounds discovery: git may
  // not look above it (GIT_CEILING_DIRECTORIES) when it locates the file's
  // repository. Without one, --root itself is the boundary.
  const rootTop = await runGit(
    [...GIT_BASE_ARGS, "rev-parse", "--show-toplevel"],
    { cwd: rootReal, maxBytes: 65536 },
  );
  const rootTopReal =
    rootTop.code === 0 && !rootTop.overflow
      ? await probe.realpath(firstLine(rootTop.stdout))
      : null;
  const boundary =
    rootTopReal !== null && within(rootReal, rootTopReal)
      ? rootTopReal
      : rootReal;
  const found = await runGit(
    [
      ...GIT_BASE_ARGS,
      "rev-parse",
      "--show-toplevel",
      "--absolute-git-dir",
      "--git-common-dir",
      "--show-prefix",
    ],
    { cwd: fileDir, maxBytes: 65536, ceiling: parentOf(boundary) },
  );
  if (found.code !== 0 || found.overflow) return none("not-in-repository");
  let lines;
  try {
    lines = strict.decode(found.stdout).split("\n");
  } catch {
    return none("unreadable");
  }
  // Four lines, the last possibly empty (the prefix at the top level); a path
  // containing a newline changes the count and is refused.
  if (
    lines.length !== 5 ||
    lines[4] !== "" ||
    lines.slice(0, 3).some((l) => !l)
  )
    return none("unreadable");
  const [topLine, gitDirLine, commonLine, prefixLine] = lines;
  const toplevel = await probe.realpath(topLine),
    gitDir = await probe.realpath(gitDirLine),
    commonDir = await probe.realpath(resolvePath(fileDir, commonLine));
  if (toplevel === null || gitDir === null || commonDir === null)
    return none("unreadable");
  const repoPath = `${prefixLine}${basename}`;
  if (!safeRepositoryPath(repoPath)) return none("unreadable");
  // Historical paths must stay inside --root. When --root is in the same
  // working tree, its prefix bounds them; when the repository is nested inside
  // --root, every path of it is inside. Anything else is refused.
  let rootPrefix, area;
  if (rootTopReal !== null && toplevel === rootTopReal) {
    const p = await runGit([...GIT_BASE_ARGS, "rev-parse", "--show-prefix"], {
      cwd: rootReal,
      maxBytes: 65536,
    });
    if (p.code !== 0 || p.overflow) return none("unreadable");
    rootPrefix = firstLine(p.stdout);
    area = toplevel;
  } else if (within(toplevel, rootReal)) {
    rootPrefix = "";
    area = rootReal;
  } else return none("unreadable");
  if (!insidePrefix(repoPath, rootPrefix)) return none("unreadable");
  // The object store must be this repository's own: its git directory and
  // common directory (a gitfile, a linked worktree) stay inside the same
  // area, and it may not borrow objects or rewrite ancestry from elsewhere.
  if (!within(gitDir, area) || !within(commonDir, area))
    return none("unreadable");
  for (const [name, allowEmpty] of [
    ["objects/info/alternates", true],
    ["objects/info/http-alternates", true],
    ["info/grafts", true],
    ["shallow", false],
  ]) {
    const state = await probe.entry(`${commonDir}/${name}`);
    if (state !== "absent" && !(allowEmpty && state === "empty"))
      return none("unreadable");
  }
  // Every later call names the checked repository explicitly; nothing is
  // discovered again.
  const pinned = [
    ...GIT_BASE_ARGS,
    `--git-dir=${gitDir}`,
    `--work-tree=${toplevel}`,
  ];

  const log = await runGit(
    [
      ...pinned,
      "log",
      "--follow",
      "--first-parent",
      "--diff-merges=first-parent",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      "--no-mailmap",
      "--encoding=UTF-8",
      "--name-only",
      "-z",
      LOG_FORMAT,
      "--",
      repoPath,
    ],
    { cwd: toplevel, maxBytes: limits.maxLogBytes },
  );
  if (log.overflow) return none("too-long");
  if (log.code !== 0) return none("unreadable");
  let entries;
  try {
    entries = parseFollowLog(log.stdout);
  } catch {
    return none("unreadable");
  }
  if (!entries.length) return none("untracked");
  if (entries.length > limits.maxListedVersions) return none("too-long");

  const versions = [];
  for (const [index, e] of entries.entries()) {
    const provenance = {
      source: "git",
      commit: e.commit,
      authorName: e.authorName,
      authorEmail: e.authorEmail,
      authoredAt: e.authoredAt,
      committedAt: e.committedAt,
      originalPath:
        e.path !== null && safeRepositoryPath(e.path) ? e.path : null,
    };
    const unavailable = (reason) =>
      versions.push({ provenance, unavailable: reason });
    if (e.pathInvalid || (e.path !== null && !safeRepositoryPath(e.path))) {
      unavailable("invalid-path");
      continue;
    }
    if (e.path === null) {
      unavailable("rename-not-followed");
      continue;
    }
    if (!insidePrefix(e.path, rootPrefix)) {
      unavailable("outside-root");
      continue;
    }
    // Newest versions are read first; the oldest beyond the cap are listed only.
    if (index >= limits.maxImportedVersions) {
      unavailable("version-limit");
      continue;
    }
    const tree = await runGit(
      [...pinned, "ls-tree", "-l", "-z", "--full-tree", e.commit, "--", e.path],
      { cwd: toplevel, maxBytes: 8192 },
    );
    if (tree.code !== 0 || tree.overflow) {
      unavailable("unreadable");
      continue;
    }
    let entry;
    try {
      entry = parseLsTree(tree.stdout);
    } catch {
      unavailable("unreadable");
      continue;
    }
    if (entry === null) {
      unavailable("deleted");
      continue;
    }
    if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode)) {
      unavailable("not-a-file");
      continue;
    }
    if (entry.size === null || entry.size > limits.maxVersionBytes) {
      unavailable("too-large");
      continue;
    }
    if (entry.size > budget.bytes)
      throw new GitHistoryError("capacity-exceeded");
    const blob = await runGit([...pinned, "cat-file", "blob", entry.oid], {
      cwd: toplevel,
      maxBytes: entry.size + 1,
    });
    if (
      blob.code !== 0 ||
      blob.overflow ||
      Buffer.byteLength(blob.stdout) !== entry.size
    ) {
      unavailable("unreadable");
      continue;
    }
    budget.bytes -= entry.size;
    versions.push({
      provenance,
      bytes: new Uint8Array(Buffer.from(blob.stdout)),
    });
  }
  return { source: "git", status: "read", versions: versions.reverse() };
}
