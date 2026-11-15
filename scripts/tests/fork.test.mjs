import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  ForkError,
  checkFork,
  isForkOwned,
  mergeUpstream,
  readForkDeclaration,
} from "../fork.mjs";

const OWN = ["planning/", "docs/findings/", "scripts/evaluate-authoring*.mjs"];

function git(root, ...args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
}
function write(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}
function commit(root, message) {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
  return git(root, "rev-parse", "HEAD").trim();
}
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-fork-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
/** An upstream repository and a fork cloned from it that declares upstream's head. */
function upstreamAndFork(t) {
  const base = temp(t);
  const upstream = join(base, "upstream");
  mkdirSync(upstream);
  git(upstream, "init", "-q", "-b", "main");
  write(upstream, "src/app.txt", "one\ntwo\nthree\n");
  write(upstream, "planning/roadmap.md", "upstream roadmap\n");
  write(upstream, "pack/neutral/pack.json", "{}\n");
  write(upstream, "docs/findings/shared.md", "base\n");
  const sha = commit(upstream, "upstream base");
  const fork = join(base, "fork");
  execFileSync("git", ["clone", "-q", upstream, fork]);
  write(fork, "pack/acme/pack.json", "{}\n");
  write(
    fork,
    "pack/acme/fork.json",
    `${JSON.stringify({ upstream: sha, own: OWN }, null, 2)}\n`,
  );
  write(fork, "planning/roadmap.md", "acme roadmap\n");
  commit(fork, "acme fork");
  return { upstream, fork, pack: join(fork, "pack/acme"), sha };
}

test("ownership: pack/, a folder, a file glob; nothing else", () => {
  assert.ok(isForkOwned("pack/acme/theme/light.css", OWN));
  assert.ok(isForkOwned("planning/Roadmap/DG-1-x/item.md", OWN));
  assert.ok(isForkOwned("scripts/evaluate-authoring-v2.mjs", OWN));
  assert.ok(isForkOwned("Claude outputs/a.md", ["Claude outputs/"]));
  assert.ok(isForkOwned("docs/x/y.md", ["docs/**/y.md"]));
  assert.ok(!isForkOwned("scripts/evaluate-authoring/deep.mjs", OWN));
  assert.ok(!isForkOwned("planningx/a.md", OWN));
  assert.ok(!isForkOwned("src/app.txt", OWN));
});

test("the declaration is validated: a short SHA, an unknown key and a path out of the repository are refused", (t) => {
  const dir = temp(t);
  for (const bad of [
    { upstream: "abc123" },
    { upstream: "a".repeat(40), extra: 1 },
    { upstream: "a".repeat(40), own: ["../outside"] },
    { upstream: "a".repeat(40), own: ["/absolute"] },
  ]) {
    writeFileSync(join(dir, "fork.json"), JSON.stringify(bad));
    assert.throws(
      () => readForkDeclaration(dir),
      ForkError,
      JSON.stringify(bad),
    );
  }
  rmSync(join(dir, "fork.json"));
  assert.equal(readForkDeclaration(dir), null);
});

test("check: not a fork passes", (t) => {
  const { fork } = upstreamAndFork(t);
  assert.deepEqual(
    checkFork({ root: fork, packDirectory: join(fork, "pack/neutral") }),
    {
      fork: false,
    },
  );
});

test("check: a clean fork, differing in pack/ and its own paths only, passes", (t) => {
  const { fork, pack, sha } = upstreamAndFork(t);
  write(fork, "docs/findings/note.md", "untracked, owned\n");
  assert.deepEqual(checkFork({ root: fork, packDirectory: pack }), {
    fork: true,
    upstream: sha,
    differences: [],
    problem: null,
  });
});

test("check: a differing file outside the fork's paths fails by path, committed or not", (t) => {
  const { fork, pack } = upstreamAndFork(t);
  write(fork, "src/app.txt", "one\nTWO\nthree\n");
  write(fork, "src/new.txt", "untracked\n");
  assert.deepEqual(checkFork({ root: fork, packDirectory: pack }).differences, [
    "src/app.txt",
    "src/new.txt",
  ]);
  commit(fork, "core edit");
  assert.deepEqual(checkFork({ root: fork, packDirectory: pack }).differences, [
    "src/app.txt",
    "src/new.txt",
  ]);
});

test("check: an own path that differs passes", (t) => {
  const { fork, pack } = upstreamAndFork(t);
  write(fork, "scripts/evaluate-authoring-x.mjs", "owned\n");
  commit(fork, "own script");
  assert.deepEqual(
    checkFork({ root: fork, packDirectory: pack }).differences,
    [],
  );
});

test("check: a missing upstream commit fails", (t) => {
  const { fork, pack } = upstreamAndFork(t);
  const declaration = JSON.parse(readFileSync(join(pack, "fork.json"), "utf8"));
  write(
    fork,
    "pack/acme/fork.json",
    JSON.stringify({ ...declaration, upstream: "b".repeat(40) }),
  );
  assert.match(
    checkFork({ root: fork, packDirectory: pack }).problem,
    /not in this repository/,
  );
});

test("check: an upstream commit that is not an ancestor of HEAD fails", (t) => {
  const { upstream, fork, pack } = upstreamAndFork(t);
  write(upstream, "src/app.txt", "one\ntwo\nthree\nfour\n");
  const later = commit(upstream, "later upstream");
  git(fork, "fetch", "-q", "origin");
  const declaration = JSON.parse(readFileSync(join(pack, "fork.json"), "utf8"));
  write(
    fork,
    "pack/acme/fork.json",
    JSON.stringify({ ...declaration, upstream: later }),
  );
  assert.match(
    checkFork({ root: fork, packDirectory: pack }).problem,
    /not an ancestor/,
  );
});

test("merge: a planning conflict keeps the fork's side, an upstream planning addition is removed, the upstream SHA is recorded", (t) => {
  const { upstream, fork, pack } = upstreamAndFork(t);
  write(upstream, "planning/roadmap.md", "upstream roadmap, next item\n");
  write(upstream, "planning/Roadmap/DG-360-x/item.md", "an upstream item\n");
  write(upstream, "src/app.txt", "one\ntwo\nthree\nfour\n");
  const later = commit(upstream, "upstream work");
  git(fork, "fetch", "-q", "origin");
  const result = mergeUpstream({
    root: fork,
    packDirectory: pack,
    ref: "origin/main",
  });
  assert.equal(result.committed, true);
  assert.equal(result.upstream, later);
  assert.deepEqual(result.kept, ["planning/roadmap.md"]);
  assert.deepEqual(result.removed, ["planning/Roadmap/DG-360-x/item.md"]);
  assert.equal(
    readFileSync(join(fork, "planning/roadmap.md"), "utf8"),
    "acme roadmap\n",
  );
  assert.ok(!existsSync(join(fork, "planning/Roadmap/DG-360-x/item.md")));
  assert.equal(
    readFileSync(join(fork, "src/app.txt"), "utf8"),
    "one\ntwo\nthree\nfour\n",
  );
  assert.equal(
    JSON.parse(readFileSync(join(pack, "fork.json"), "utf8")).upstream,
    later,
  );
  assert.equal(git(fork, "status", "--porcelain"), "");
  assert.deepEqual(
    checkFork({ root: fork, packDirectory: pack }).differences,
    [],
  );
});

test("merge: a real code conflict stops, lists it and commits nothing", (t) => {
  const { upstream, fork, pack, sha } = upstreamAndFork(t);
  write(upstream, "src/app.txt", "one\nupstream two\nthree\n");
  commit(upstream, "upstream edit");
  write(fork, "src/app.txt", "one\nfork two\nthree\n");
  const head = commit(fork, "fork edit");
  git(fork, "fetch", "-q", "origin");
  const result = mergeUpstream({
    root: fork,
    packDirectory: pack,
    ref: "origin/main",
  });
  assert.equal(result.committed, false);
  assert.deepEqual(result.conflicts, ["src/app.txt"]);
  assert.equal(git(fork, "rev-parse", "HEAD").trim(), head);
  assert.equal(
    JSON.parse(readFileSync(join(pack, "fork.json"), "utf8")).upstream,
    sha,
  );
});

test("merge: refused without a declaration or with a dirty tree", (t) => {
  const { fork, pack } = upstreamAndFork(t);
  assert.throws(
    () =>
      mergeUpstream({
        root: fork,
        packDirectory: join(fork, "pack/neutral"),
        ref: "origin/main",
      }),
    /declares no fork/,
  );
  write(fork, "src/app.txt", "dirty\n");
  assert.throws(
    () =>
      mergeUpstream({ root: fork, packDirectory: pack, ref: "origin/main" }),
    /not clean/,
  );
});

test("merge: an upstream change that merges cleanly inside a fork-owned path is reset to the fork's side, a deletion too", (t) => {
  const { upstream, fork, pack } = upstreamAndFork(t);
  write(fork, "planning/keep.md", "the fork's own\n");
  commit(fork, "fork planning file");
  // Upstream: an untouched fork-owned file changes, another is deleted; no conflict in git terms.
  write(upstream, "docs/findings/shared.md", "upstream rewrite\n");
  write(upstream, "planning/keep.md", "upstream's copy\n");
  commit(upstream, "upstream adds the same path");
  git(upstream, "rm", "-q", "planning/roadmap.md");
  commit(upstream, "upstream deletes the roadmap");
  git(fork, "fetch", "-q", "origin");
  const result = mergeUpstream({
    root: fork,
    packDirectory: pack,
    ref: "origin/main",
  });
  assert.equal(result.committed, true);
  assert.equal(
    readFileSync(join(fork, "docs/findings/shared.md"), "utf8"),
    "base\n",
  );
  assert.equal(
    readFileSync(join(fork, "planning/keep.md"), "utf8"),
    "the fork's own\n",
  );
  assert.equal(
    readFileSync(join(fork, "planning/roadmap.md"), "utf8"),
    "acme roadmap\n",
  );
  assert.equal(git(fork, "status", "--porcelain"), "");
});

test("merge: in a linked worktree a fork-owned conflict is resolved and committed", (t) => {
  const { upstream, fork } = upstreamAndFork(t);
  const tree = join(dirname(fork), "worktree");
  git(fork, "worktree", "add", "-q", "-b", "side", tree);
  write(upstream, "planning/roadmap.md", "upstream roadmap, next item\n");
  commit(upstream, "upstream planning");
  git(tree, "fetch", "-q", "origin");
  const result = mergeUpstream({
    root: tree,
    packDirectory: join(tree, "pack/acme"),
    ref: "origin/main",
  });
  assert.equal(result.committed, true);
  assert.equal(
    readFileSync(join(tree, "planning/roadmap.md"), "utf8"),
    "acme roadmap\n",
  );
});
