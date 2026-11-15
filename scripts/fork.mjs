/**
 * A fork of Atlas declares itself in its pack (`pack/<id>/fork.json`, schema/fork-declaration.v1.json):
 * the upstream commit it last merged and the paths it owns outright beyond `pack/`. Two tools read
 * it (docs/organization-pack.md, "Forking"):
 *
 * - the gate's fork-difference step (scripts/fork-check.mjs): every file that differs from the
 *   declared upstream commit outside `pack/` and the owned paths fails, by path;
 * - the merge helper (scripts/fork-merge-upstream.mjs): merges an upstream ref, keeps the fork's
 *   side in its own paths, and commits only when nothing else conflicts.
 *
 * Both read git only, never the network. Without a declaration the checkout is no fork.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";

export const FORK_FILE = "fork.json";
const SCHEMA = JSON.parse(
  readFileSync(
    new URL("../schema/fork-declaration.v1.json", import.meta.url),
    "utf8",
  ),
);
const validate = new Ajv2020({ allErrors: true, strict: true }).compile(SCHEMA);

export class ForkError extends Error {}

/** The fork declaration in `packDirectory`, validated, or null when the pack declares none. */
export function readForkDeclaration(packDirectory) {
  const file = join(packDirectory, FORK_FILE);
  if (!existsSync(file)) return null;
  let declaration;
  try {
    declaration = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new ForkError(`${FORK_FILE} is not JSON: ${error.message}`);
  }
  if (!validate(declaration)) {
    const [first] = validate.errors;
    throw new ForkError(
      `${FORK_FILE}${first.instancePath || ""} ${first.message} (schema/fork-declaration.v1.json)`,
    );
  }
  return declaration;
}

/** `pattern` (a path, a folder ending in `/`, or a glob with `*` and `**`) as a test of a path. */
function ownedTest(pattern) {
  if (!pattern.includes("*"))
    return pattern.endsWith("/")
      ? (path) => path.startsWith(pattern)
      : (path) => path === pattern || path.startsWith(`${pattern}/`);
  const source = pattern
    .split(/(\*\*\/?|\*)/)
    .map((part) =>
      part === "**" || part === "**/"
        ? ".*"
        : part === "*"
          ? "[^/]*"
          : part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  const re = new RegExp(`^${source}(?:/.*)?$`);
  return (path) => re.test(path);
}

/** Whether `path` (repository-relative, `/`-separated) is fork-owned: under `pack/` or `own`. */
export function isForkOwned(path, own, { packPrefix = "pack/" } = {}) {
  if (path.startsWith(packPrefix)) return true;
  return own.some((pattern) => ownedTest(pattern)(path));
}

const git = (root, args, options = {}) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
const tryGit = (root, args) => {
  try {
    return { ok: true, out: git(root, args) };
  } catch (error) {
    return { ok: false, out: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
};
const lines = (text) => text.split("\n").filter(Boolean);

/**
 * The gate's fork check of the checkout at `root` whose active pack is `packDirectory`:
 * `{ fork: false }`, or `{ fork: true, upstream, differences: [paths], problem }` where
 * `problem` names a missing or non-ancestor upstream commit.
 */
export function checkFork({ root, packDirectory }) {
  const declaration = readForkDeclaration(packDirectory);
  if (!declaration) return { fork: false };
  const { upstream, own = [] } = declaration;
  if (!tryGit(root, ["cat-file", "-e", `${upstream}^{commit}`]).ok)
    return {
      fork: true,
      upstream,
      differences: [],
      problem: `the declared upstream commit ${upstream} is not in this repository`,
    };
  if (!tryGit(root, ["merge-base", "--is-ancestor", upstream, "HEAD"]).ok)
    return {
      fork: true,
      upstream,
      differences: [],
      problem: `the declared upstream commit ${upstream} is not an ancestor of HEAD`,
    };
  // The working tree (tracked changes, staged or not, and untracked files) against upstream.
  const changed = new Set([
    ...lines(git(root, ["diff", "--name-only", "--no-renames", upstream])),
    ...lines(git(root, ["ls-files", "--others", "--exclude-standard"])),
  ]);
  const packPrefix = `${relative(root, packDirectory).split(sep)[0]}/`;
  const differences = [...changed]
    .filter((path) => !isForkOwned(path, own, { packPrefix }))
    .sort();
  return { fork: true, upstream, differences, problem: null };
}

/**
 * Merges `ref` into the fork at `root` (a clean working tree). In the fork's own paths
 * (`pack/<id>/` and `own`) the fork's side wins: every change the merge makes there (a
 * conflict, a clean modification or deletion) is reset to HEAD and an upstream addition is
 * removed; elsewhere git's merge stands. With no conflict left it records `ref`'s commit as
 * the declared upstream and commits; otherwise it leaves the merge for a person and returns
 * the conflicting paths. Returns `{ committed, upstream, conflicts, kept, removed }`.
 */
export function mergeUpstream({ root, packDirectory, ref, log = () => {} }) {
  const declaration = readForkDeclaration(packDirectory);
  if (!declaration)
    throw new ForkError(
      `the active pack declares no fork (${FORK_FILE}); nothing to merge into`,
    );
  if (lines(git(root, ["status", "--porcelain"])).length)
    throw new ForkError("the working tree is not clean; commit or stash first");
  const upstream = git(root, ["rev-parse", `${ref}^{commit}`]).trim();
  const packPath = relative(root, packDirectory).split(sep).join("/");
  const own = [`${packPath}/`, ...(declaration.own ?? [])];
  const owned = (path) =>
    isForkOwned(path, own, { packPrefix: `${packPath}/` });
  const merge = tryGit(root, [
    "merge",
    "--no-commit",
    "--no-ff",
    "-m",
    `Merge upstream ${upstream.slice(0, 12)}`,
    upstream,
  ]);
  // A merge in progress, wherever git keeps it (a linked worktree's .git is a file).
  if (
    !merge.ok &&
    !tryGit(root, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).ok
  )
    throw new ForkError(`git merge failed: ${merge.out.trim()}`);
  const kept = [];
  const removed = [];
  const head = new Set(
    lines(git(root, ["ls-tree", "-r", "--name-only", "HEAD"])),
  );
  // In the fork's own paths the fork's side wins outright: every path the merge changed there
  // (a conflict, a clean modification or deletion, an addition) goes back to HEAD's version,
  // and a path HEAD does not have is removed (the fork keeps its own folder only).
  const changed = new Set([
    ...lines(git(root, ["diff", "--name-only", "--diff-filter=U"])),
    ...lines(
      git(root, ["diff", "--cached", "--name-only", "--no-renames", "HEAD"]),
    ),
  ]);
  for (const path of [...changed].sort())
    if (owned(path)) {
      if (head.has(path)) {
        git(root, ["checkout", "HEAD", "--", path]);
        kept.push(path);
      } else {
        git(root, ["rm", "-q", "-f", "--ignore-unmatch", "--", path]);
        rmSync(join(root, path), { force: true });
        removed.push(path);
      }
    }
  const conflicts = lines(
    git(root, ["diff", "--name-only", "--diff-filter=U"]),
  );
  if (conflicts.length) {
    log(
      `fork merge: ${conflicts.length} conflict(s) outside the fork's own paths; resolve them, then commit:\n  ${conflicts.join("\n  ")}`,
    );
    return { committed: false, upstream, conflicts, kept, removed };
  }
  const file = join(packDirectory, FORK_FILE);
  writeFileSync(
    file,
    `${JSON.stringify({ ...declaration, upstream }, null, 2)}\n`,
  );
  git(root, ["add", "--", relative(root, file)]);
  git(root, ["commit", "-q", "--no-edit"]);
  return { committed: true, upstream, conflicts: [], kept, removed };
}
