#!/usr/bin/env node
// The public-tree guard (DG-405, owner decision 8 of RS-35): run logs and agent hand-off notes
// are local to the maintainer's machine and must never be tracked, because the tracked tree is
// what a public repository would publish.
//
//   node scripts/check-public-tree.mjs [--root <dir>]
//
// Exit 0: no tracked file sits under an internal-only folder. Exit 1: hits, one path per line.
// A folder that is not a git checkout (an export, an archive) has no tracked files to publish:
// it says so and passes. `pnpm lint:claude` runs this check through .claude/lints/validate.mjs.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Folders whose files stay on the maintainer's machine. */
export const INTERNAL_ONLY = ["planning/runs/", ".claude/handoff/", ".local/"];

/** The tracked paths among `files` that sit under an internal-only folder. */
export function internalPaths(files) {
  return files.filter((file) =>
    INTERNAL_ONLY.some((folder) => file.startsWith(folder)),
  );
}

/** Tracked files of the checkout at `root`, or null when it is not a git checkout. */
export function trackedFiles(root) {
  try {
    const out = execFileSync("git", ["-C", root, "ls-files", "-z"], {
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 512,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

/** Violations for the checkout at `root`: an array of messages (empty: fine). */
export function checkPublicTree(root) {
  const files = trackedFiles(root);
  if (files === null) return [];
  return internalPaths(files).map(
    (file) =>
      `${file}: internal-only path is tracked (run logs and hand-off notes live in the git-ignored .local/)`,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const at = process.argv.indexOf("--root");
  const root = path.resolve(
    at > 0
      ? process.argv[at + 1]
      : fileURLToPath(new URL("..", import.meta.url)),
  );
  if (trackedFiles(root) === null) {
    console.log("not a git checkout: nothing tracked to publish, skipped");
    process.exit(0);
  }
  const errors = checkPublicTree(root);
  for (const error of errors) console.error(error);
  process.exit(errors.length ? 1 : 0);
}
