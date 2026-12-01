// Tests for the next-wp revert proof's dependency choice (DG-513). The end-to-end cases build a
// fixture repository whose branch adds a package; nothing here runs pnpm or touches the network.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  chooseDependencies,
  lockfilesMatch,
} from "../../skills/next-wp/scripts/revert-proof-deps.mjs";

const script = fileURLToPath(
  new URL("../../skills/next-wp/scripts/revert-proof.mjs", import.meta.url),
);
const LOCK_OLD =
  "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies: {}\n";
const LOCK_NEW =
  "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      depx:\n        specifier: 1.0.0\n        version: 1.0.0\n";

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const nodeModules = (dir, lock, withDep) => {
  write(path.join(dir, "node_modules/.pnpm/lock.yaml"), lock);
  if (withDep) {
    write(
      path.join(dir, "node_modules/depx/package.json"),
      '{"name":"depx","version":"1.0.0","type":"module","main":"index.js"}',
    );
    write(
      path.join(dir, "node_modules/depx/index.js"),
      "export const n = 42;\n",
    );
  }
};

// main/ holds the base commit and a stale node_modules (no depx). wt/ is the reviewed
// worktree on branch "feature": it adds depx to the lockfile and a fix that imports it.
function fixture() {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "revert-proof-fixture-")),
  );
  const main = path.join(root, "main");
  fs.mkdirSync(main);
  git(main, "init", "--quiet", "-b", "main");
  git(main, "config", "user.email", "t@example.com");
  git(main, "config", "user.name", "t");
  write(path.join(main, "pnpm-lock.yaml"), LOCK_OLD);
  write(path.join(main, "lib.mjs"), "export const value = () => 1;\n");
  write(path.join(main, ".gitignore"), "node_modules\n");
  git(main, "add", "-A");
  git(main, "commit", "--quiet", "-m", "base");
  const base = git(main, "rev-parse", "HEAD");
  const wt = path.join(root, "wt");
  git(main, "worktree", "add", "--quiet", "-b", "feature", wt);
  write(path.join(wt, "pnpm-lock.yaml"), LOCK_NEW);
  write(
    path.join(wt, "lib.mjs"),
    'import { n } from "depx";\nexport const value = () => n;\n',
  );
  write(
    path.join(wt, "dep.test.mjs"),
    'import assert from "node:assert/strict";\nimport test from "node:test";\nimport { value } from "./lib.mjs";\ntest("uses the new dependency", () => {\n  assert.equal(value(), 42);\n});\n',
  );
  git(wt, "add", "-A");
  git(wt, "commit", "--quiet", "-m", "feature");
  nodeModules(main, LOCK_OLD, false);
  return { root, main, wt, base };
}

const run = (fx, env = {}) => {
  const clean = { ...process.env, ...env };
  delete clean.NODE_TEST_CONTEXT;
  const res = spawnSync(
    process.execPath,
    [script, "-C", fx.wt, "--base", fx.base, "--json"],
    { encoding: "utf8", env: clean },
  );
  return {
    code: res.status,
    report: JSON.parse(res.stdout),
    stderr: res.stderr,
  };
};

test("lockfilesMatch accepts equal documents regardless of key order", () => {
  assert.equal(lockfilesMatch(LOCK_NEW, LOCK_NEW), true);
  assert.equal(
    lockfilesMatch("a: 1\nb:\n  y: 2\n  x: 3\n", "b:\n  x: 3\n  y: 2\na: 1\n"),
    true,
  );
  assert.equal(lockfilesMatch(LOCK_OLD, LOCK_NEW), false);
  assert.equal(lockfilesMatch(null, LOCK_NEW), false);
});

test("chooseDependencies prefers the worktree, then main, then an offline install", () => {
  const fx = fixture();
  try {
    const tree = fx.wt;
    const candidates = [
      { source: "worktree", dir: fx.wt },
      { source: "main", dir: fx.main },
    ];
    const never = () => assert.fail("installer must not run");
    nodeModules(fx.wt, LOCK_NEW, true);
    assert.equal(
      chooseDependencies({ tree, candidates, install: never }).source,
      "worktree",
    );
    fs.rmSync(path.join(fx.wt, "node_modules"), { recursive: true });
    nodeModules(fx.main, LOCK_NEW, true);
    assert.equal(
      chooseDependencies({ tree, candidates, install: never }).source,
      "main",
    );
    nodeModules(fx.main, LOCK_OLD, false);
    assert.equal(
      chooseDependencies({ tree, candidates, install: () => ({ ok: true }) })
        .source,
      "installed",
    );
    const none = chooseDependencies({
      tree,
      candidates,
      install: () => ({ ok: false, detail: "ERR_PNPM_NO_OFFLINE_TARBALL" }),
    });
    assert.equal(none.source, "none");
    assert.match(
      none.reason,
      /no node_modules matches the head lockfile and the offline install failed/,
    );
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test("without a head lockfile the fallback names the candidate it used", () => {
  const fx = fixture();
  try {
    const tree = path.join(fx.root, "no-lock");
    fs.mkdirSync(tree);
    nodeModules(fx.wt, LOCK_NEW, true);
    const chosen = chooseDependencies({
      tree,
      candidates: [
        { source: "worktree", dir: fx.wt },
        { source: "main", dir: fx.main },
      ],
      install: () => assert.fail("installer must not run"),
    });
    assert.equal(chosen.source, "worktree");
    assert.equal(chosen.dir, path.join(fx.wt, "node_modules"));
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test("a branch that adds a dependency is proven with the reviewed worktree's node_modules", () => {
  const fx = fixture();
  try {
    nodeModules(fx.wt, LOCK_NEW, true);
    const { code, report } = run(fx);
    assert.equal(report.dependencies.source, "worktree");
    assert.deepEqual(
      report.tests.map((t) => t.verdict),
      ["proven"],
    );
    assert.equal(code, 0);
    // the scratch worktree is gone
    assert.doesNotMatch(
      git(fx.main, "worktree", "list"),
      /revert-proof-[^/]*\/tree/,
    );
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});

test("no matching node_modules and a failing offline install is inconclusive, never fails-at-head", () => {
  const fx = fixture();
  try {
    const fakePnpm = path.join(fx.root, "fake-pnpm.sh");
    write(fakePnpm, "#!/bin/sh\necho offline tarball missing >&2\nexit 1\n");
    fs.chmodSync(fakePnpm, 0o755);
    const { code, report } = run(fx, { REVERT_PROOF_PNPM: fakePnpm });
    assert.equal(report.dependencies.source, "none");
    assert.match(report.dependencies.reason, /offline install failed/);
    assert.deepEqual(
      report.tests.map((t) => t.verdict),
      ["inconclusive"],
    );
    assert.equal(code, 1);
    assert.doesNotMatch(
      git(fx.main, "worktree", "list"),
      /revert-proof-[^/]*\/tree/,
    );
  } finally {
    fs.rmSync(fx.root, { recursive: true, force: true });
  }
});
