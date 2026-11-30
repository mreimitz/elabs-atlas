// Tests for prune-evidence.mjs. Tooling test, NOT part of `pnpm check`. Run with
// `pnpm hooks:test`. Each case builds a throwaway project directory; the real
// `.local/evidence/` is never touched.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "prune-evidence.mjs",
);
const DAY = 24 * 60 * 60 * 1000;
const made = [];

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prune-evidence-"));
  made.push(dir);
  return dir;
}
function write(root, rel, ageDays) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "x");
  const when = new Date(Date.now() - ageDays * DAY);
  fs.utimesSync(file, when, when);
  return file;
}
function run(root, env = {}) {
  return spawnSync(process.execPath, [HOOK], {
    input: "{}",
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...env },
  });
}

afterEach(() => {
  for (const dir of made.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});

describe("prune-evidence", () => {
  it("deletes files older than seven days and keeps newer ones", () => {
    const root = project();
    const old = write(root, ".local/evidence/run1/shot.png", 8);
    const fresh = write(root, ".local/evidence/run2/shot.png", 1);
    const res = run(root);
    assert.equal(res.status, 0);
    assert.equal(fs.existsSync(old), false);
    assert.equal(fs.existsSync(path.join(root, ".local/evidence/run1")), false);
    assert.equal(fs.existsSync(fresh), true);
  });

  it("prints nothing, because SessionStart output reaches every session", () => {
    const root = project();
    write(root, ".local/evidence/a.log", 30);
    const res = run(root);
    assert.equal(res.stdout, "");
    assert.equal(res.stderr, "");
  });

  it("never follows a symbolic link out of .local/evidence", () => {
    const root = project();
    const outside = write(root, "keep/data.txt", 30);
    fs.mkdirSync(path.join(root, ".local/evidence"), { recursive: true });
    fs.symlinkSync(
      path.join(root, "keep"),
      path.join(root, ".local/evidence/link-to-keep"),
    );
    run(root, { ATLAS_EVIDENCE_MAX_AGE_DAYS: "0" });
    assert.equal(fs.existsSync(outside), true);
    assert.equal(
      fs.existsSync(path.join(root, ".local/evidence/link-to-keep")),
      false,
    );
  });

  it("does nothing and exits 0 without a .local/evidence folder", () => {
    const root = project();
    write(root, "other/file.txt", 30);
    assert.equal(run(root).status, 0);
    assert.equal(fs.existsSync(path.join(root, "other/file.txt")), true);
  });
});
