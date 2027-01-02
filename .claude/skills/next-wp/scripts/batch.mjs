#!/usr/bin/env node
// One batch at a time. On 1 and 2 January 2027 four batches were stacked on each other while the
// first could not land; each red check then held all of them, and nothing reached main for 13 hours.
//   node .claude/skills/next-wp/scripts/batch.mjs status        list batches that have not landed
//   node .claude/skills/next-wp/scripts/batch.mjs open <name>   branch wp/batch-<name> from main in
//                                                               its own worktree; exit 1 while
//                                                               another batch has not landed
// A batch is open while its branch has commits that main lacks and its worktree exists. Landing it,
// or removing its worktree after dropping it, closes it.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PREFIX = "refs/heads/wp/batch-";
export const LATE_HOURS = 3;

const git = (repo, ...args) =>
  execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

/** Batches with commits that main does not have, oldest first. */
export function openBatches(repo, now = Date.now()) {
  const batches = [];
  for (const block of git(repo, "worktree", "list", "--porcelain").split(
    "\n\n",
  )) {
    const branch = block.match(/^branch (.+)$/m)?.[1];
    if (!branch?.startsWith(PREFIX)) continue;
    // "+" marks a commit whose change main does not hold under another SHA either.
    const missing = git(repo, "cherry", "refs/heads/main", branch)
      .split("\n")
      .filter((line) => line.startsWith("+"))
      .map((line) => line.slice(2));
    if (!missing.length) continue;
    const since = Math.min(
      ...git(repo, "show", "-s", "--format=%ct", ...missing)
        .split("\n")
        .map(Number),
    );
    batches.push({
      branch: branch.slice("refs/heads/".length),
      worktree: block.match(/^worktree (.+)$/m)[1],
      commits: missing.length,
      hours: (now / 1000 - since) / 3600,
    });
  }
  return batches.sort((a, b) => b.hours - a.hours);
}

export const describeBatch = (batch) =>
  `${batch.branch}: ${batch.commits} commit(s) not on main, oldest ${batch.hours.toFixed(1)} h` +
  (batch.hours > LATE_HOURS
    ? ` — late: take the red or unfinished item out and land the rest`
    : "");

/** Create the batch branch and worktree, or throw with the batches in the way. */
export function openBatch(repo, name) {
  if (!/^[\w.-]+$/.test(name ?? ""))
    throw new Error("usage: batch.mjs open <YYYY-MM-DD-n>");
  const inTheWay = openBatches(repo);
  if (inTheWay.length)
    throw new Error(
      `not opened: a batch has not landed.\n${inTheWay.map(describeBatch).join("\n")}\n` +
        "Land it first, or drop it by removing its worktree. Never build a batch on another one.",
    );
  const main = git(repo, "worktree", "list", "--porcelain").match(
    /^worktree (.+)$/m,
  )[1];
  const worktree = path.join(main, ".claude", "worktrees", `batch-${name}`);
  git(repo, "worktree", "add", worktree, "-b", `wp/batch-${name}`, "main");
  return worktree;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command = "status", name] = process.argv.slice(2);
  try {
    if (command === "open") {
      console.log(`opened ${openBatch(process.cwd(), name)}`);
    } else if (command === "status") {
      const batches = openBatches(process.cwd());
      console.log(
        batches.map(describeBatch).join("\n") || "no batch is waiting to land",
      );
    } else throw new Error("usage: batch.mjs status | open <YYYY-MM-DD-n>");
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
