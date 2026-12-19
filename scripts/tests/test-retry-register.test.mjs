import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  classify,
  expiringSoon,
  ownerStatus,
  readRegister,
  recordFlakes,
  registerProblems,
  retrySteps,
  stepFailures,
  today,
} from "../test-retry-register.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

const entry = (more = {}) => ({
  kind: "unit",
  id: "scripts/tests/a.test.mjs",
  owner: "DG-1",
  reason: "times out under load",
  evidence: "night run 2026-12-18, log x",
  since: "2026-12-19",
  expires: "2027-01-02",
  ...more,
});
const context = (more = {}) => ({
  day: "2026-12-20",
  exists: () => true,
  owner: () => "active",
  ...more,
});

test("DG-597: the retry register is well formed, owned by active items and not expired", () => {
  const problems = registerProblems(readRegister(root), {
    day: today(),
    exists: (file) => fs.existsSync(path.join(root, file)),
    owner: (tag) => ownerStatus(root, tag),
  });
  assert.deepEqual(problems, []);
});

test("DG-597: a register entry needs an owner, evidence, an existing test and at most 14 days", () => {
  assert.deepEqual(registerProblems([entry()], context()), []);
  assert.deepEqual(
    registerProblems(
      [entry({ kind: "flaky", owner: "me", evidence: "", since: "19.12." })],
      context(),
    ),
    [
      "unit scripts/tests/a.test.mjs: kind must be one of unit, db, walk",
      "unit scripts/tests/a.test.mjs: evidence is missing",
      "unit scripts/tests/a.test.mjs: owner must be a roadmap item (DG-NN)",
      "unit scripts/tests/a.test.mjs: since must be YYYY-MM-DD",
    ].map((text) => text.replace("unit scripts", "flaky scripts")),
  );
  assert.deepEqual(
    registerProblems([entry({ expires: "2027-01-03" })], context()),
    ["unit scripts/tests/a.test.mjs: listed for 15 days; at most 14"],
  );
  assert.deepEqual(registerProblems([entry(), entry()], context()), [
    "unit scripts/tests/a.test.mjs: listed twice",
  ]);
  assert.deepEqual(
    registerProblems(
      [entry({ kind: "db", id: "gone" })],
      context({ exists: () => false }),
    ),
    ["db gone: scripts/integration/gone.test.mjs does not exist"],
  );
  assert.match(
    registerProblems([entry()], context({ owner: () => "retired" }))[0],
    /owner DG-1 is retired/,
  );
  // No planning bundle (the neutral export): the owner cannot be checked, so it is not.
  assert.deepEqual(
    registerProblems([entry()], context({ owner: () => null })),
    [],
  );
  assert.deepEqual(
    registerProblems([entry({ kind: "walk", id: "keys walk" })], context()),
    ["walk keys walk: a walk step is one step name"],
  );
});

test("DG-597: an expired entry fails, naming the entry and its owner", () => {
  assert.deepEqual(
    registerProblems([entry()], context({ day: "2027-01-02" })),
    [],
  );
  assert.deepEqual(
    registerProblems([entry()], context({ day: "2027-01-03" })),
    [
      "unit scripts/tests/a.test.mjs: expired on 2027-01-02; DG-1 fixes the test, or renews the entry with new evidence, or removes it",
    ],
  );
  assert.deepEqual(
    expiringSoon([entry(), entry({ expires: "2026-12-30" })], "2026-12-27").map(
      (item) => item.expires,
    ),
    ["2026-12-30"],
  );
});

test("DG-597: a step's log says which unit files, DB suites or walk steps failed", () => {
  const cwd = "/repo";
  const suite = (failed) =>
    [
      ...failed.flatMap((file, at) => [
        `not ok ${at + 1} - t`,
        "  ---",
        `  location: '${cwd}/${file}:3:1'`,
        "  ...",
      ]),
      "# tests 9",
      `# pass ${9 - failed.length}`,
      `# fail ${failed.length}`,
      "# cancelled 0",
      "# skipped 0",
    ].join("\n");
  assert.deepEqual(
    stepFailures({
      key: "check",
      log: suite(["scripts/tests/a.test.mjs"]),
      cwd,
    }),
    { kind: "unit", ids: ["scripts/tests/a.test.mjs"] },
  );
  // The tests passed but check failed later (build, UI audit), or never got to its summary.
  assert.equal(stepFailures({ key: "check", log: suite([]), cwd }), null);
  assert.equal(stepFailures({ key: "check", log: "error TS2322", cwd }), null);
  assert.deepEqual(
    stepFailures({
      key: "db",
      log: 'suite output\n{"failedSuites":["seals","store"]}\n{"cleanup":"removed"}\n',
      cwd,
    }),
    { kind: "db", ids: ["seals", "store"] },
  );
  assert.equal(stepFailures({ key: "db", log: "Docker silent", cwd }), null);
  assert.deepEqual(
    stepFailures({
      key: "walk",
      log: "x\nWALK FAILED STEPS: keysWalk, toolbars\n",
      cwd,
    }),
    { kind: "walk", ids: ["keysWalk", "toolbars"] },
  );
  assert.equal(
    stepFailures({ key: "walk", log: "walk did not start", cwd }),
    null,
  );
  assert.equal(stepFailures({ key: "lint", log: "x", cwd }), null);
});

test("DG-597: only unexpired entries of the same kind cover a failure", () => {
  const entries = [
    entry({ kind: "db", id: "seals" }),
    entry({ kind: "db", id: "store", expires: "2026-12-19" }),
    entry({ kind: "walk", id: "toolbars" }),
  ];
  const { listed, unlisted } = classify(
    { kind: "db", ids: ["seals", "store", "toolbars"] },
    entries,
    "2026-12-20",
  );
  assert.deepEqual(
    listed.map((item) => item.id),
    ["seals"],
  );
  assert.deepEqual(unlisted, ["store", "toolbars"]);
});

test("DG-597: a retry runs only the listed tests, and a unit retry ends check's build and audit", () => {
  const unit = retrySteps({ kind: "unit", ids: ["scripts/tests/a.test.mjs"] });
  assert.deepEqual(
    unit.map((step) => step.key),
    ["retry-unit", "retry-build", "retry-audit-ui"],
  );
  assert.deepEqual(unit[0].args.slice(-2), [
    "--test-concurrency=1",
    "scripts/tests/a.test.mjs",
  ]);
  assert.deepEqual(
    retrySteps({ kind: "db", ids: ["seals", "store"] })[0].args,
    ["scripts/test-managed-db.mjs", "--keep-going", "--suite", "seals,store"],
  );
  assert.deepEqual(
    retrySteps(
      { kind: "walk", ids: ["toolbars"] },
      { passthrough: ["--origin", "http://x", "--from", "keysWalk"] },
    )[0].args,
    [
      "scripts/tests/managed-e2e-browser.mjs",
      "--origin",
      "http://x",
      "--only",
      "toolbars",
    ],
  );
});

test("DG-597: each known flake is recorded on its entry and counted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "retry-register-"));
  try {
    const file = path.join(dir, "known-flakes.jsonl");
    const seals = entry({ kind: "db", id: "seals" });
    assert.equal(recordFlakes(file, [seals], { head: "a" })[0].flakes, 1);
    const both = recordFlakes(file, [seals, entry()], { head: "b" });
    assert.deepEqual(
      both.map((item) => item.flakes),
      [2, 1],
    );
    assert.equal(fs.readFileSync(file, "utf8").trim().split("\n").length, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
