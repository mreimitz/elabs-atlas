/**
 * The DB runner takes a `--suite` selection in the full run's order. The gate names the suites a
 * change reaches sorted by file name; run in that order, `managed-store` (which checks the
 * database fails closed before migration) ran after suites that had already migrated the shared
 * database, and failed.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DB_SUITES } from "../db-suites.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const list = (...args) => {
  const run = spawnSync(
    process.execPath,
    ["scripts/test-managed-db.mjs", ...args, "--list"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim().split("\n");
};
const path = (name) => `scripts/integration/${name}.test.mjs`;

test("a --suite selection in file-name order runs in the full run's order", () => {
  // The gate's order for a change reaching these suites: sorted by file name.
  const byName = [
    "managed-comments",
    "managed-projects",
    "managed-projects-migration",
    "managed-store",
  ];
  assert.deepEqual(list("--suite", byName.join(",")), [
    path("managed-store"),
    path("managed-comments"),
    path("managed-projects-migration"),
    path("managed-projects"),
  ]);
});

test("every DB integration suite has a place in the full run's order", () => {
  const files = fs
    .readdirSync(`${root}scripts/integration`)
    .filter((file) => file.endsWith(".test.mjs"))
    .map((file) => `scripts/integration/${file}`)
    .sort();
  assert.deepEqual([...DB_SUITES].sort(), files);
  assert.deepEqual(list(), DB_SUITES);
});
