// DG-405: scripts/check-public-tree.mjs fails when an internal-only path is tracked.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../check-public-tree.mjs", import.meta.url),
);

function repo(t, tracked, { git = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-public-tree-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (git) execFileSync("git", ["init", "-q", dir]);
  for (const file of tracked) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), "x\n");
  }
  if (git && tracked.length)
    execFileSync("git", ["-C", dir, "add", "-f", "--", ...tracked]);
  return dir;
}

const run = (dir) =>
  spawnSync("node", [script, "--root", dir], { encoding: "utf8" });

test("a tracked run log fails the check and is named", (t) => {
  const result = run(repo(t, ["README.md", "planning/runs/2026-11-29.md"]));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /planning\/runs\/2026-11-29\.md/);
});

test("a tracked hand-off note or .local file fails the check", (t) => {
  for (const file of [".claude/handoff/DG-1-1.md", ".local/runs/a.md"]) {
    const result = run(repo(t, ["README.md", file]));
    assert.equal(result.status, 1, file);
    assert.match(result.stderr, new RegExp(file.replace(/[.\\/]/g, "\\$&")));
  }
});

test("a tree without internal-only paths passes", (t) => {
  assert.equal(run(repo(t, ["README.md", "planning/Roadmap/a.md"])).status, 0);
});

test("a folder that is not a git checkout passes", (t) => {
  const result = run(repo(t, ["planning/runs/a.md"], { git: false }));
  assert.equal(result.status, 0);
  assert.match(result.stdout, /not a git checkout/);
});

test("the real repository tracks no internal-only path", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const result = spawnSync("node", [script, "--root", root], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
});
