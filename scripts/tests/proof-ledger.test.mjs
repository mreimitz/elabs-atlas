// When a whole proof run may run again (owner decision 2026-12-21): the pure rules.
// The gate's wiring is tested in gate.test.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  isAppPath,
  ledgerFile,
  proofRepeatRefusal,
  readLedger,
  recordProofRun,
} from "../proof-ledger.mjs";

const now = new Date("2026-12-22T09:00:00Z");
const hoursBefore = (hours) =>
  new Date(now.getTime() - hours * 3600000).toISOString();
const ledger = (kind, hours) => ({
  [kind]: { head: "497cf479b0000", started: hoursBefore(hours), result: "red" },
});

test("tests, docs, planning, instructions, the gate and the test runners are not the app; everything else is", () => {
  for (const file of [
    "scripts/tests/managed-e2e-browser.mjs",
    "scripts/tests/helpers/story-workflow-walk.mjs",
    "scripts/integration/x.mjs",
    "docs/testing.md",
    "planning/Roadmap/plans/current.md",
    ".claude/CLAUDE.md",
    ".github/workflows/ci.yml",
    "scripts/test-retry-register.json",
    "scripts/walk-step-durations.json",
    "scripts/gate.mjs",
    "scripts/heavy-lock.mjs",
    "scripts/proof-ledger.mjs",
    "scripts/test-managed-db.mjs",
    "README.md",
  ])
    assert.equal(isAppPath(file), false, file);
  for (const file of [
    "src/App.tsx",
    "server/managed/routes/tables.mjs",
    "schema/v1.json",
    "package.json",
    "pnpm-lock.yaml",
    "scripts/build-managed.mjs",
    "scripts/ensure-managed-engine.mjs",
  ])
    assert.equal(isAppPath(file), true, file);
});

test("a whole run with no earlier run on record, or with the owner's yes, is never refused", () => {
  const changedSince = () => [];
  assert.equal(
    proofRepeatRefusal("walk", { ledger: {}, changedSince, env: {}, now }),
    null,
  );
  assert.equal(
    proofRepeatRefusal("walk", {
      ledger: ledger("walk", 1),
      changedSince,
      env: { ATLAS_PROOF_REPEAT: "1" },
      now,
    }),
    null,
  );
  // Another kind's run does not hold this one back.
  assert.equal(
    proofRepeatRefusal("full", {
      ledger: ledger("walk", 1),
      changedSince,
      env: {},
      now,
    }),
    null,
  );
});

test("within 12 hours a second whole run is refused, app change or not, and names what to run instead", () => {
  const appChanged = () => ["src/App.tsx"];
  const cases = {
    full: /pnpm gate --after-full <commit>/,
    "db-all": /test-managed-db\.mjs --suite <name>/,
    walk: /pnpm gate --walk -- --only <step>/,
  };
  for (const [kind, hint] of Object.entries(cases)) {
    const refusal = proofRepeatRefusal(kind, {
      ledger: ledger(kind, 3),
      changedSince: appChanged,
      env: {},
      now,
    });
    assert.match(refusal, /3\.0 hours ago: at most one a night/);
    assert.match(refusal, /497cf479b \(red\)/);
    assert.match(refusal, hint);
    assert.match(refusal, /ATLAS_PROOF_REPEAT=1/);
  }
});

test("after 12 hours a whole run goes only when the app changed since the last one", () => {
  const run = (changed) =>
    proofRepeatRefusal("walk", {
      ledger: ledger("walk", 13),
      changedSince: () => changed,
      env: {},
      now,
    });
  assert.match(
    run(["scripts/tests/managed-e2e-browser.mjs", "docs/testing.md"]),
    /nothing in the app changed since \(2 test, doc or planning file\(s\) only/,
  );
  assert.match(run([]), /nothing in the app changed since \(no change/);
  assert.equal(run(["scripts/tests/x.mjs", "server/managed/app.mjs"]), null);
  // A commit unknown here cannot be compared: the run goes.
  assert.equal(run(null), null);
});

test("the ledger keeps the last run of each kind and survives a missing or broken file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-proof-ledger-"));
  try {
    const file = ledgerFile(path.join(dir, "atlas-gate"));
    assert.deepEqual(readLedger(file), {});
    recordProofRun(file, "walk", { head: "a", result: "red" });
    recordProofRun(file, "full", { head: "b", result: "green" });
    recordProofRun(file, "walk", { head: "c", result: "green" });
    assert.deepEqual(readLedger(file), {
      walk: { head: "c", result: "green" },
      full: { head: "b", result: "green" },
    });
    fs.writeFileSync(file, "{broken");
    assert.deepEqual(readLedger(file), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
