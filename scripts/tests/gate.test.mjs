// `pnpm gate`: the change-aware check. These tests pin which tests a change selects, when it
// falls back to the whole suite, that the green stamp follows the exact working tree, and that
// the machine-wide lock for heavy runs is taken, waited on and stolen from a dead holder, and
// that the pool of test-run slots lets no more than its size run at once.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  acquireLock,
  acquireSlot,
  buildGraph,
  planGate,
  suiteResult,
  testConcurrency,
  treeHash,
} from "../gate-plan.mjs";
import {
  inProofWindow,
  keepAwake,
  proofMayStart,
  proofRefusal,
} from "../heavy-lock.mjs";
import { historyCheckFiles } from "../pack-checks.mjs";
import { findAfterFullStamp, findFullStamp } from "../release/release.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

const fixture = {
  "package.json": "{}",
  // A type-only import and a comment naming a file are no runtime dependency.
  "src/a.ts":
    'import { b } from "./b";\nimport type { O } from "./orphan";\nexport const a = b;\n',
  "src/b.ts": "export const b = 1;\n",
  "src/c.tsx":
    '// Unlike src/b.ts, this loads lazily.\nimport "./c.css";\nexport const lazy = () => import("./lazy/thing");\n',
  "src/c.css": ".c {}\n",
  "src/lazy/thing.ts": "export const thing = 1;\n",
  "src/glob.ts":
    'export const all = import.meta.glob("../workspace/starters/*/*.yaml");\n',
  "src/orphan.ts": "export const orphan = 1;\n",
  // Help text naming a folder word is not a path: no dependency on src/lazy/. Nor is a folder
  // in the reader's home (`~/.claude/hooks/`): no dependency on this repository's .claude/hooks/.
  "src/prose.ts":
    'export const hint = "A part saved under lazy/ loads later.";\nexport const home = "Add it to your hooks (~/.claude/hooks/).";\n',
  "workspace/starters/x/one.yaml": "a: 1\n",
  "scripts/fixtures/data/one.json": "{}",
  "scripts/tests/helper.mjs": "export const helper = 1;\n",
  "scripts/tests/a.test.mjs":
    'const load = (p) => server.ssrLoadModule(`${root}src/${p}`);\nawait load("a.ts");\n',
  "scripts/tests/c.test.mjs": "await runnerImport(`${root}src/c.tsx`);\n",
  "scripts/tests/prose.test.mjs":
    "await runnerImport(`${root}src/prose.ts`);\n",
  "scripts/tests/glob.test.mjs":
    'const file = path.join(root, "src", "glob.ts");\n',
  "scripts/tests/fixture.test.mjs":
    'fs.readdirSync(new URL("../fixtures/data/", import.meta.url));\n',
  "scripts/tests/uses-helper.test.mjs": 'import "./helper.mjs";\n',
  "scripts/tests/joined.test.mjs":
    'fs.readFileSync(join(root, "src", "lazy", "thing.ts"));\n',
  "scripts/tests/unrelated.test.mjs": "assert.equal(1, 1);\n",
  "scripts/integration/store.test.mjs": 'import "../../src/b.ts";\n',
  "planning/Roadmap/x.md": "# x\n",
  ".claude/hooks/h.mjs": "export {};\n",
  ".claude/rules/r.md": "# r\n",
};
const graph = buildGraph(Object.keys(fixture), (file) => fixture[file]);
const plan = (changed, options = {}) =>
  planGate({ graph, changed, deleted: [], ...options });

test("a change selects the unit tests that reach it and nothing else", () => {
  assert.deepEqual(plan(["src/b.ts"]).unit, {
    mode: "some",
    files: ["scripts/tests/a.test.mjs"],
    total: 8,
  });
  assert.deepEqual(plan(["src/b.ts"]).db, [
    "scripts/integration/store.test.mjs",
  ]);
});

test("dynamic imports, CSS, globs, joined paths and fixture folders count; prose does not", () => {
  const files = (changed) => plan(changed).unit.files;
  assert.deepEqual(files(["src/lazy/thing.ts"]), [
    "scripts/tests/c.test.mjs",
    "scripts/tests/joined.test.mjs",
  ]);
  assert.deepEqual(files(["src/c.css"]), ["scripts/tests/c.test.mjs"]);
  assert.deepEqual(files(["src/glob.ts"]), ["scripts/tests/glob.test.mjs"]);
  assert.deepEqual(files(["workspace/starters/x/one.yaml"]), [
    "scripts/tests/glob.test.mjs",
  ]);
  assert.deepEqual(files(["workspace/starters/y/new.yaml"]), [
    "scripts/tests/glob.test.mjs",
  ]);
  assert.deepEqual(files(["scripts/fixtures/data/one.json"]), [
    "scripts/tests/fixture.test.mjs",
  ]);
  assert.deepEqual(files(["scripts/tests/helper.mjs"]), [
    "scripts/tests/uses-helper.test.mjs",
  ]);
  assert.deepEqual(files(["scripts/tests/unrelated.test.mjs"]), [
    "scripts/tests/unrelated.test.mjs",
  ]);
  assert.deepEqual(files([".claude/hooks/h.mjs"]), []);
});

test("DG-597: error messages, prose and a loader's folder list are names, not loads", () => {
  const files = {
    "scripts/run-db.mjs": 'import "./db-helper.mjs";\n',
    "scripts/db-helper.mjs": "export const helper = 1;\n",
    // Every DB suite says how to run it; only the second one loads the runner's helper.
    "scripts/integration/one.test.mjs":
      'if (!process.env.DB) throw Error("Run only via scripts/run-db.mjs");\n',
    "scripts/integration/two.test.mjs":
      'throw new TypeError(`Run only via scripts/run-db.mjs`);\nimport "../db-helper.mjs";\n',
    // An error class given a path, not a message, still names it.
    "scripts/tests/upload.test.mjs":
      'reject(new UploadError("scripts/db-helper.mjs"));\n',
    // A loader comparing against test folders, and the bare name it maps to the kit.
    "scripts/loader.mjs":
      '// gate-plan: names-start\nconst KIT = "@kit/x";\nconst KIT_URL = new URL("../kit/index.mjs", import.meta.url);\nconst DIRS = ["scripts/tests/", "scripts/integration/"];\n// gate-plan: names-end\nexport const resolve = () => KIT_URL;\n',
    "kit/index.mjs": "export const kit = 1;\n",
    "scripts/tests/helper.mjs": "export const helper = 1;\n",
    "scripts/tests/ui.test.mjs": 'import "../loader.mjs";\n',
    "scripts/tests/kit.test.mjs":
      'import { kit } from "@atlas/pack-test-kit";\n',
    "test-kit/index.mjs": "export const kit = 1;\n",
    // Prose outside a test names a file; two literals side by side still join into a path.
    "scripts/reads.mjs":
      'export const hint = "see src/data.json, or run node scripts/run-db.mjs";\nexport const read = () => fs.readFileSync(path.join(HERE, "..", "src", "data.json"));\n',
    "src/data.json": "{}",
    "scripts/tests/reads.test.mjs": 'import "../reads.mjs";\n',
    // A test's own sentences still count: its tables name what it checks.
    "scripts/tests/pairs.test.mjs":
      'const pairs = ["scripts/run-db.mjs > x"];\n',
  };
  const g = buildGraph(Object.keys(files), (file) => files[file]);
  const p = (changed) => planGate({ graph: g, changed, deleted: [] });
  assert.deepEqual(p(["scripts/run-db.mjs"]).db, []);
  assert.deepEqual(p(["scripts/run-db.mjs"]).unit.files, [
    "scripts/tests/pairs.test.mjs",
  ]);
  assert.deepEqual(p(["scripts/db-helper.mjs"]).db, [
    "scripts/integration/two.test.mjs",
  ]);
  // The runner imports the helper, and the pairs test names the runner.
  assert.deepEqual(p(["scripts/db-helper.mjs"]).unit.files, [
    "scripts/tests/pairs.test.mjs",
    "scripts/tests/upload.test.mjs",
  ]);
  assert.deepEqual(p(["scripts/tests/helper.mjs"]).unit.files, []);
  assert.deepEqual(p(["kit/index.mjs"]).unit.files, []);
  assert.deepEqual(p(["test-kit/index.mjs"]).unit.files, [
    "scripts/tests/kit.test.mjs",
  ]);
  assert.deepEqual(p(["src/data.json"]).unit.files, [
    "scripts/tests/reads.test.mjs",
  ]);
});

test("toolchain files, deleted code and wide changes run the whole suite", () => {
  assert.equal(plan(["package.json"]).unit.mode, "full");
  assert.equal(plan(["patches/x.patch"]).unit.mode, "full");
  assert.equal(
    plan(["src/c.tsx"], { deleted: ["src/b.ts"] }).unit.mode,
    "full",
  );
  assert.equal(plan(["src/b.ts"], { fullRatio: 0.1 }).unit.mode, "full");
  assert.equal(plan(["planning/Roadmap/x.md"]).unit.mode, "none");
});

test("a change reaching more than half the DB suites runs only those it touches directly", () => {
  const files = {
    "src/core.ts": "export const core = 1;\n",
    "src/mid.ts": 'import "./core";\n',
    "scripts/integration/one.test.mjs": 'import "../../src/mid.ts";\n',
    "scripts/integration/two.test.mjs": 'import "../../src/mid.ts";\n',
    "scripts/integration/direct.test.mjs": 'import "../../src/core.ts";\n',
    "scripts/integration/other.test.mjs": "assert.equal(1, 1);\n",
  };
  const g = buildGraph(Object.keys(files), (file) => files[file]);
  const p = (changed) => planGate({ graph: g, changed, deleted: [] });
  // Three of four suites reach src/core.ts; only one names it.
  assert.deepEqual(p(["src/core.ts"]).db, [
    "scripts/integration/direct.test.mjs",
  ]);
  assert.equal(p(["src/core.ts"]).dbReached, 3);
  // A changed suite counts as touched.
  assert.deepEqual(p(["src/core.ts", "scripts/integration/one.test.mjs"]).db, [
    "scripts/integration/direct.test.mjs",
    "scripts/integration/one.test.mjs",
  ]);
  // Half or fewer: every suite the change reaches.
  assert.deepEqual(p(["src/mid.ts"]).db, [
    "scripts/integration/one.test.mjs",
    "scripts/integration/two.test.mjs",
  ]);
  assert.equal(p(["src/mid.ts"]).dbReached, null);
});

test("a migration change runs every migration suite, even when the DB selection narrows", () => {
  const files = {
    "server/managed/migrations/001-a.sql": "SELECT 1;\n",
    "server/managed/migrations/002-b.sql": "SELECT 1;\n",
    "src/core.ts": "export const core = 1;\n",
    "scripts/integration/one.test.mjs": 'import "../../src/core.ts";\n',
    "scripts/integration/two.test.mjs": 'import "../../src/core.ts";\n',
    "scripts/integration/three.test.mjs": 'import "../../src/core.ts";\n',
    "scripts/integration/x-design-packages-migration.test.mjs":
      'readFile("server/managed/migrations/001-a.sql");\n',
    "scripts/integration/x-template-versions-migration.test.mjs":
      "assert.equal(1, 1);\n",
    "scripts/integration/x-migration-inbox.test.mjs": "assert.equal(1, 1);\n",
  };
  const g = buildGraph(Object.keys(files), (file) => files[file]);
  const p = (changed) => planGate({ graph: g, changed, deleted: [] });
  // A new migration no suite names: both migration suites run, and nothing else.
  assert.deepEqual(p(["server/managed/migrations/002-b.sql"]).db, [
    "scripts/integration/x-design-packages-migration.test.mjs",
    "scripts/integration/x-template-versions-migration.test.mjs",
  ]);
  // A change that narrows the selection (3 of 6 suites reached by src/core.ts) still keeps them.
  assert.deepEqual(
    p(["src/core.ts", "server/managed/migrations/002-b.sql"]).db,
    [
      "scripts/integration/one.test.mjs",
      "scripts/integration/three.test.mjs",
      "scripts/integration/two.test.mjs",
      "scripts/integration/x-design-packages-migration.test.mjs",
      "scripts/integration/x-template-versions-migration.test.mjs",
    ],
  );
  // No migration changed: no migration suite.
  assert.deepEqual(p(["src/core.ts"]).db, [
    "scripts/integration/one.test.mjs",
    "scripts/integration/three.test.mjs",
    "scripts/integration/two.test.mjs",
  ]);
});

test("the active pack's checks are unit tests; another pack's checks never run", () => {
  const files = {
    "src/core.ts": "export const core = 1;\n",
    "scripts/tests/core.test.mjs": 'import "../../src/core.ts";\n',
    "pack/one/checks/core.test.mjs": 'import "../../../src/core.ts";\n',
    "pack/one/checks/deep/core.test.mjs": 'import "../../../../src/core.ts";\n',
    "pack/one/checks/fixtures/a.yaml": "a: 1\n",
    "pack/one/checks/fixture.test.mjs":
      'fs.readFileSync(new URL("./fixtures/a.yaml", import.meta.url));\n',
    "pack/two/checks/core.test.mjs": 'import "../../../src/core.ts";\n',
  };
  const g = buildGraph(Object.keys(files), (file) => files[file]);
  const p = (changed, packId) =>
    planGate({ graph: g, changed, deleted: [], fullRatio: 1, packId });
  assert.deepEqual(p(["src/core.ts"], "one").unit, {
    mode: "some",
    files: [
      "pack/one/checks/core.test.mjs",
      "pack/one/checks/deep/core.test.mjs",
      "scripts/tests/core.test.mjs",
    ],
    total: 4,
  });
  assert.deepEqual(p(["pack/one/checks/fixtures/a.yaml"], "one").unit.files, [
    "pack/one/checks/fixture.test.mjs",
  ]);
  assert.deepEqual(p(["src/core.ts"], "two").unit.files, [
    "pack/two/checks/core.test.mjs",
    "scripts/tests/core.test.mjs",
  ]);
  // A pack without checks, or no pack named: only scripts/tests/.
  assert.deepEqual(p(["src/core.ts"], "neutral").unit.files, [
    "scripts/tests/core.test.mjs",
  ]);
  assert.deepEqual(p(["src/core.ts"]).unit.files, [
    "scripts/tests/core.test.mjs",
  ]);
});

test("a history folder's checks are unit tests that follow the files they read", () => {
  const files = {
    "src/core.ts": "export const core = 1;\n",
    "scripts/tests/core.test.mjs": 'import "../../src/core.ts";\n',
    "planning/Roadmap/item.md": "# item\n",
    "scripts/history-checks/planning/items.test.mjs":
      'import "../../../src/core.ts";\nfs.readdirSync(new URL("../../../planning/Roadmap/", import.meta.url));\n',
    "scripts/history-checks/mcp/evaluation/bench.test.mjs":
      'import "../../../../src/core.ts";\n',
    "scripts/history-checks/planning/notes.md": "# not a test\n",
  };
  const g = buildGraph(Object.keys(files), (file) => files[file]);
  const p = (changed) =>
    planGate({ graph: g, changed, deleted: [], fullRatio: 1 });
  assert.deepEqual(p(["src/core.ts"]).unit, {
    mode: "some",
    files: [
      "scripts/history-checks/mcp/evaluation/bench.test.mjs",
      "scripts/history-checks/planning/items.test.mjs",
      "scripts/tests/core.test.mjs",
    ],
    total: 3,
  });
  assert.deepEqual(p(["planning/Roadmap/item.md"]).unit.files, [
    "scripts/history-checks/planning/items.test.mjs",
  ]);
  // A test reaching code covers it.
  assert.deepEqual(p(["src/core.ts"]).uncovered, []);
});

test("the unit runner lists the history checks present, and none without the folder", () => {
  const dir = scratch();
  try {
    assert.deepEqual(historyCheckFiles({ root: dir }), []);
    for (const file of [
      "scripts/history-checks/planning/items.test.mjs",
      "scripts/history-checks/mcp/evaluation/bench.test.mjs",
      "scripts/history-checks/planning/fixtures/a.json",
      "scripts/history-checks/top.test.mjs",
    ]) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), "\n");
    }
    assert.deepEqual(historyCheckFiles({ root: dir }), [
      "scripts/history-checks/mcp/evaluation/bench.test.mjs",
      "scripts/history-checks/planning/items.test.mjs",
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("changed code no test reaches is reported", () => {
  assert.deepEqual(plan(["src/orphan.ts", "src/b.ts"]).uncovered, [
    "src/orphan.ts",
  ]);
});

test("format, lint, typecheck and the instruction checks follow the files", () => {
  const p = plan(
    [
      "src/b.ts",
      "src/c.css",
      "planning/Roadmap/x.md",
      ".claude/hooks/h.mjs",
      ".claude/rules/r.md",
    ],
    { deleted: [] },
  );
  assert.deepEqual(p.format, [
    "src/b.ts",
    "src/c.css",
    "planning/Roadmap/x.md",
    ".claude/hooks/h.mjs",
    ".claude/rules/r.md",
  ]);
  assert.deepEqual(p.lint, ["src/b.ts", ".claude/hooks/h.mjs"]);
  assert.equal(p.typecheck, true);
  assert.equal(p.uiAudit, true);
  assert.equal(p.planning, true);
  assert.equal(p.hooks, true);
  assert.equal(p.claudeLint, true);
  const docsOnly = plan(["planning/Roadmap/x.md"]);
  assert.equal(docsOnly.typecheck, false);
  assert.equal(docsOnly.uiAudit, false);
  assert.equal(docsOnly.hooks, false);
});

test("a leaf change in this repository selects a small share of the suite", () => {
  const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter((file) => file && fs.existsSync(path.join(root, file)));
  const real = buildGraph(files, (file) =>
    fs.readFileSync(path.join(root, file), "utf8"),
  );
  const p = planGate({
    graph: real,
    changed: ["server/managed/identity-config.mjs"],
    deleted: [],
  });
  assert.equal(p.unit.mode, "some");
  assert.ok(
    p.unit.files.includes("scripts/tests/managed-auth-routes.test.mjs"),
  );
  assert.ok(
    p.unit.files.length < p.unit.total / 2,
    `${p.unit.files.length} of ${p.unit.total} selected`,
  );
  // DG-597: the DB runner's helpers and a DB test helper reach a few tests, not every DB
  // suite (their "Run only via" message) or every UI test (the CSS loader's folder list).
  const runner = planGate({
    graph: real,
    changed: ["scripts/db-suite-plan.mjs"],
    deleted: [],
  });
  assert.equal(runner.dbReached, null);
  assert.ok(runner.db.length <= 8, runner.db.join(", "));
  assert.ok(runner.unit.files.length < 60, `${runner.unit.files.length}`);
  const helper = planGate({
    graph: real,
    changed: ["scripts/integration/statement-trace.mjs"],
    deleted: [],
  });
  assert.ok(helper.unit.files.length < 60, `${helper.unit.files.length}`);
});

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "atlas-gate-"));
}

test("the green stamp follows the exact working tree and leaves the index alone", () => {
  const dir = scratch();
  try {
    const git = (...args) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    git("init", "--quiet");
    fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
    git("add", "a.txt");
    const first = treeHash(dir);
    assert.equal(treeHash(dir), first);
    fs.writeFileSync(path.join(dir, "a.txt"), "two\n");
    const edited = treeHash(dir);
    assert.notEqual(edited, first);
    fs.writeFileSync(path.join(dir, "new.txt"), "new\n");
    assert.notEqual(treeHash(dir), edited);
    assert.equal(git("diff", "--cached", "--name-only"), "a.txt");
    assert.match(git("status", "--short"), /\?\? new\.txt/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the tree id sees a same-size edit made in the same second as the index", () => {
  // Git trusts a file's size and mtime unless that mtime is not older than the index
  // ("racy git"). A copied throwaway index must keep the real one's mtime, or such an
  // edit is missed and a stale green stamp is reported for a changed tree.
  const dir = scratch();
  try {
    const git = (...args) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    git("init", "--quiet");
    git("config", "core.trustctime", "false");
    const file = path.join(dir, "a.txt");
    const index = path.join(dir, ".git", "index");
    const then = new Date("2026-01-01T00:00:00Z");
    fs.writeFileSync(file, "one\n");
    fs.utimesSync(file, then, then);
    git("add", "a.txt");
    fs.utimesSync(index, then, then);
    const first = treeHash(dir);
    fs.writeFileSync(file, "two\n");
    fs.utimesSync(file, then, then);
    assert.notEqual(treeHash(dir), first);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the heavy-run lock is taken, waited on, and stolen from a dead holder", async () => {
  const dir = scratch();
  try {
    const lock = path.join(dir, "heavy.lock");
    const release = await acquireLock(lock, { label: "first" });
    assert.equal(JSON.parse(fs.readFileSync(lock, "utf8")).pid, process.pid);
    release();
    assert.equal(fs.existsSync(lock), false);

    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    fs.writeFileSync(lock, JSON.stringify({ pid: dead, label: "gone" }));
    const stolen = await acquireLock(lock, { label: "second" });
    assert.equal(JSON.parse(fs.readFileSync(lock, "utf8")).label, "second");
    stolen();

    fs.writeFileSync(
      lock,
      JSON.stringify({ pid: process.ppid, label: "busy", started: 0 }),
    );
    const waits = [];
    setTimeout(() => fs.rmSync(lock), 150);
    const later = await acquireLock(lock, {
      label: "third",
      pollMs: 20,
      onWait: (holder) => waits.push(holder.label),
    });
    assert.deepEqual(waits, ["busy"]);
    later();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the test-run slots admit as many runs as there are slots, then wait", async () => {
  const dir = scratch();
  try {
    const slots = [
      path.join(dir, "unit-0.lock"),
      path.join(dir, "unit-1.lock"),
    ];
    const first = await acquireSlot(slots, { label: "first" });
    const second = await acquireSlot(slots, { label: "second" });
    assert.deepEqual(
      slots.map((file) => JSON.parse(fs.readFileSync(file, "utf8")).label),
      ["first", "second"],
    );

    const waits = [];
    setTimeout(() => first(), 150);
    const third = await acquireSlot(slots, {
      label: "third",
      pollMs: 20,
      onWait: (holder) => waits.push(holder.label),
    });
    assert.deepEqual(waits, ["first"]);
    assert.equal(JSON.parse(fs.readFileSync(slots[0], "utf8")).label, "third");

    second();
    third();
    assert.equal(
      slots.some((file) => fs.existsSync(file)),
      false,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed heavy run on an unchanged tree is refused; a walk that never started is not; failed steps get a rerun command", () => {
  const dir = scratch();
  try {
    const git = (...args) => execFileSync("git", args, { cwd: dir });
    fs.mkdirSync(path.join(dir, "scripts/tests"), { recursive: true });
    for (const file of [
      "scripts/gate.mjs",
      "scripts/gate-plan.mjs",
      "scripts/heavy-lock.mjs",
      "scripts/pack-checks.mjs",
      "scripts/db-suite-plan.mjs",
      "scripts/db-suites.mjs",
      "scripts/db-suite-durations.json",
      "scripts/test-retry-register.mjs",
      "scripts/proof-ledger.mjs",
    ])
      fs.copyFileSync(path.join(root, file), path.join(dir, file));
    // The fake walk counts its runs and exits with the code it is given; a failed one names
    // its failed steps as the real walk does (DG-246).
    fs.writeFileSync(
      path.join(dir, "scripts/tests/managed-e2e-browser.mjs"),
      'import fs from "node:fs";\nfs.appendFileSync(process.env.WALK_RUNS, "run\\n");\nif (process.env.WALK_EXIT === "1") console.error("WALK FAILED STEPS: keysWalk,explorerWalk");\nprocess.exit(Number(process.env.WALK_EXIT));\n',
    );
    fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
    git("init", "--quiet", "--initial-branch=main");
    git("add", ".");
    git(
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "--quiet",
      "-m",
      "x",
    );
    // Outside the repository: a new file there would change the tree it tests.
    const runs = `${dir}-runs.log`;
    const gate = (exit, ...args) => {
      const result = spawnSync(
        process.execPath,
        ["scripts/gate.mjs", "--walk", ...args],
        {
          cwd: dir,
          encoding: "utf8",
          // The whole walk is a proof run: this test plays the test supervisor.
          env: {
            ...process.env,
            ATLAS_PROOF: "1",
            // Proof runs start only at night (DG-597); this test may run in the day.
            ATLAS_PROOF_DAYTIME: "1",
            // It tests the failed-tree memory, so it repeats whole walks within an hour.
            // The once-a-night rule (owner decision 2026-12-21) has its own test below.
            ATLAS_PROOF_REPEAT: "1",
            WALK_RUNS: runs,
            WALK_EXIT: String(exit),
          },
        },
      );
      const count = fs.existsSync(runs)
        ? fs.readFileSync(runs, "utf8").split("\n").filter(Boolean).length
        : 0;
      return { code: result.status, output: result.stdout, count };
    };

    const notStarted = gate(75);
    assert.equal(notStarted.code, 75);
    assert.match(notStarted.output, /the walk never started/);
    assert.doesNotMatch(notStarted.output, /Run only them/);
    const failed = gate(1);
    assert.equal(failed.code, 1);
    assert.equal(failed.count, 2);
    assert.match(
      failed.output,
      /the walk's failed steps: keysWalk, explorerWalk\. Run only them with:\n {2}pnpm gate --walk -- --only keysWalk,explorerWalk\n/,
    );
    const refused = gate(1);
    assert.equal(refused.code, 1);
    assert.equal(refused.count, 2);
    assert.match(refused.output, /already failed on this exact tree/);
    const forced = gate(0, "--force");
    assert.equal(forced.code, 0);
    assert.equal(forced.count, 3);
    fs.writeFileSync(path.join(dir, "fix.txt"), "changed\n");
    assert.equal(gate(1).count, 4);
    // A selected run's rerun keeps its other arguments and replaces the selection.
    const selected = gate(
      1,
      "--",
      "--origin",
      "http://localhost:6181",
      "--from",
      "keysWalk",
    );
    assert.equal(selected.count, 5);
    assert.match(
      selected.output,
      /pnpm gate --walk -- --origin http:\/\/localhost:6181 --only keysWalk,explorerWalk\n/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(`${dir}-runs.log`, { force: true });
  }
});

test("DG-597: a proof run's failures that the retry register lists all run once more alone; a second failure, an unlisted or an expired one is red", () => {
  const dir = scratch();
  try {
    const git = (...args) => execFileSync("git", args, { cwd: dir });
    fs.mkdirSync(path.join(dir, "scripts/tests"), { recursive: true });
    for (const file of [
      "scripts/gate.mjs",
      "scripts/gate-plan.mjs",
      "scripts/heavy-lock.mjs",
      "scripts/pack-checks.mjs",
      "scripts/db-suite-plan.mjs",
      "scripts/db-suites.mjs",
      "scripts/db-suite-durations.json",
      "scripts/test-retry-register.mjs",
      "scripts/proof-ledger.mjs",
    ])
      fs.copyFileSync(path.join(root, file), path.join(dir, file));
    // The fake walk fails both steps when it runs whole; run with --only, it exits RETRY_EXIT.
    fs.writeFileSync(
      path.join(dir, "scripts/tests/managed-e2e-browser.mjs"),
      'import fs from "node:fs";\nfs.appendFileSync(process.env.WALK_RUNS, `${["walk", ...process.argv.slice(2)].join(" ")}\\n`);\nif (process.argv.includes("--only")) process.exit(Number(process.env.RETRY_EXIT));\nconsole.error("WALK FAILED STEPS: keysWalk,explorerWalk");\nprocess.exit(1);\n',
    );
    fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
    git("init", "--quiet", "--initial-branch=main");
    git("add", ".");
    git(
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "--quiet",
      "-m",
      "x",
    );
    const runs = `${dir}-runs.log`;
    const listing = (...entries) =>
      fs.writeFileSync(
        path.join(dir, "scripts/test-retry-register.json"),
        JSON.stringify({
          entries: entries.map(([id, expires = "9999-12-31"]) => ({
            kind: "walk",
            id,
            owner: "DG-1",
            reason: "r",
            evidence: "e",
            since: "2026-12-19",
            expires,
          })),
        }),
      );
    const gate = (retryExit) => {
      fs.rmSync(runs, { force: true });
      const result = spawnSync(
        process.execPath,
        ["scripts/gate.mjs", "--walk", "--force"],
        {
          cwd: dir,
          encoding: "utf8",
          env: {
            ...process.env,
            ATLAS_PROOF: "1",
            ATLAS_PROOF_DAYTIME: "1",
            // It repeats whole runs within minutes; the once-a-night rule (owner
            // decision 2026-12-21) has its own test.
            ATLAS_PROOF_REPEAT: "1",
            WALK_RUNS: runs,
            RETRY_EXIT: String(retryExit),
          },
        },
      );
      const ran = fs.existsSync(runs)
        ? fs.readFileSync(runs, "utf8").split("\n").filter(Boolean)
        : [];
      return { code: result.status, output: result.stdout, ran };
    };
    const stamps = () =>
      fs.existsSync(path.join(dir, ".git/atlas-gate/stamps"))
        ? fs.readdirSync(path.join(dir, ".git/atlas-gate/stamps"))
        : [];

    listing(["keysWalk"], ["explorerWalk"]);
    const flaky = gate(0);
    assert.equal(flaky.code, 0, flaky.output);
    assert.deepEqual(flaky.ran, ["walk", "walk --only keysWalk,explorerWalk"]);
    assert.match(flaky.output, /every failure is in the retry register/);
    assert.match(
      flaky.output,
      /known flake: walk keysWalk failed in the step and passed alone \(1 recorded; owner DG-1/,
    );
    const flakes = fs
      .readFileSync(
        path.join(dir, ".git/atlas-gate/known-flakes.jsonl"),
        "utf8",
      )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.deepEqual(
      flakes.map((line) => line.id),
      ["keysWalk", "explorerWalk"],
    );
    const [stamp] = stamps();
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(
          path.join(dir, ".git/atlas-gate/stamps", stamp),
          "utf8",
        ),
      ).knownFlakes.map((item) => item.id),
      ["keysWalk", "explorerWalk"],
    );

    // Each case below changes the register, so its tree has no green stamp.
    listing(["keysWalk"], ["explorerWalk", "9999-12-30"]);
    const twice = gate(1);
    assert.equal(twice.code, 1);
    assert.equal(twice.ran.length, 2);
    assert.match(twice.output, /failed a second time, alone: red/);

    listing(["keysWalk"]);
    const unlisted = gate(0);
    assert.equal(unlisted.code, 1);
    assert.deepEqual(unlisted.ran, ["walk"]);
    assert.match(unlisted.output, /not in the retry register: explorerWalk/);

    listing(["keysWalk"], ["explorerWalk", "2000-01-01"]);
    const expired = gate(0);
    assert.equal(expired.code, 1);
    assert.deepEqual(expired.ran, ["walk"]);
    assert.match(
      expired.output,
      /the retry register's entry walk explorerWalk expired on 2000-01-01 \(owner DG-1\)/,
    );
    assert.equal(stamps().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(`${dir}-runs.log`, { force: true });
  }
});

test("DG-597: a DB run names its failed suites with the command that runs only them, and retries listed ones alone", () => {
  const dir = scratch();
  try {
    const git = (...args) => execFileSync("git", args, { cwd: dir });
    fs.mkdirSync(path.join(dir, "scripts/integration"), { recursive: true });
    for (const file of [
      "scripts/gate.mjs",
      "scripts/gate-plan.mjs",
      "scripts/heavy-lock.mjs",
      "scripts/pack-checks.mjs",
      "scripts/db-suite-plan.mjs",
      "scripts/db-suites.mjs",
      "scripts/db-suite-durations.json",
      "scripts/test-retry-register.mjs",
      "scripts/proof-ledger.mjs",
    ])
      fs.copyFileSync(path.join(root, file), path.join(dir, file));
    // The fake DB runner fails two suites when it runs them all; with --suite it exits 0.
    fs.writeFileSync(
      path.join(dir, "scripts/test-managed-db.mjs"),
      'import fs from "node:fs";\nfs.appendFileSync(process.env.DB_RUNS, `${["db", ...process.argv.slice(2)].join(" ")}\\n`);\nif (process.argv.includes("--suite")) process.exit(0);\nconsole.log(JSON.stringify({ failedSuites: ["seals", "store"] }));\nprocess.exit(1);\n',
    );
    fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
    git("init", "--quiet", "--initial-branch=main");
    git("add", ".");
    git(
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "--quiet",
      "-m",
      "x",
    );
    const runs = `${dir}-runs.log`;
    const gate = () => {
      fs.rmSync(runs, { force: true });
      const result = spawnSync(
        process.execPath,
        ["scripts/gate.mjs", "--db", "all", "--force"],
        {
          cwd: dir,
          encoding: "utf8",
          env: {
            ...process.env,
            ATLAS_PROOF: "1",
            ATLAS_PROOF_DAYTIME: "1",
            // It repeats whole runs within minutes; the once-a-night rule (owner
            // decision 2026-12-21) has its own test.
            ATLAS_PROOF_REPEAT: "1",
            DB_RUNS: runs,
          },
        },
      );
      return {
        code: result.status,
        output: result.stdout,
        ran: fs.readFileSync(runs, "utf8").split("\n").filter(Boolean),
      };
    };

    const red = gate();
    assert.equal(red.code, 1);
    assert.deepEqual(red.ran, ["db --keep-going"]);
    assert.match(
      red.output,
      /the failed DB suites: seals, store\. Run only them with:\n {2}node scripts\/test-managed-db\.mjs --keep-going --suite seals,store\n/,
    );

    fs.writeFileSync(
      path.join(dir, "scripts/test-retry-register.json"),
      JSON.stringify({
        entries: ["seals", "store"].map((id) => ({
          kind: "db",
          id,
          owner: "DG-1",
          reason: "r",
          evidence: "e",
          since: "2026-12-19",
          expires: "9999-12-31",
        })),
      }),
    );
    const flaky = gate();
    assert.equal(flaky.code, 0, flaky.output);
    assert.deepEqual(flaky.ran, [
      "db --keep-going",
      "db --keep-going --suite seals,store",
    ]);
    assert.match(
      flaky.output,
      /known flake: db store failed in the step and passed alone/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(`${dir}-runs.log`, { force: true });
  }
});

/** The end of a whole-suite log: one failed test per `[file, name]`, then the counts. */
function suiteLog(cwd, failures, counts = {}) {
  const totals = {
    tests: 40,
    pass: 40 - failures.length,
    fail: failures.length,
  };
  return [
    "ok 1 - something else",
    ...failures.flatMap(([file, name], at) => [
      `not ok ${at + 2} - ${name}`,
      "  ---",
      "  duration_ms: 1.5",
      "  type: 'test'",
      `  location: '${cwd}/${file}:20:1'`,
      "  ...",
    ]),
    ...Object.entries({ ...totals, cancelled: 0, skipped: 0, ...counts }).map(
      ([key, value]) => `# ${key} ${value}`,
    ),
    "",
  ].join("\n");
}

test("a whole-suite log names its failed files, or nothing when the suite did not finish", () => {
  const failures = [
    ["scripts/tests/b.test.mjs", "one"],
    ["scripts/tests/a.test.mjs", "two"],
    ["scripts/tests/b.test.mjs", "three"],
  ];
  const log = suiteLog("/w", failures);
  assert.deepEqual(suiteResult(log, "/w/"), {
    tests: 40,
    pass: 37,
    fail: 3,
    cancelled: 0,
    skipped: 0,
    files: ["scripts/tests/a.test.mjs", "scripts/tests/b.test.mjs"],
  });
  const refused = {
    "no summary": log.slice(0, log.indexOf("# tests")),
    "cancelled tests": suiteLog("/w", failures, { cancelled: 2 }),
    "a failure without its file": log.replace(/ {2}location.*\n/, ""),
    "a failure outside the checkout": log.replace("'/w/", "'/elsewhere/"),
    "fewer failures named than counted": suiteLog("/w", failures, { fail: 4 }),
  };
  for (const [label, text] of Object.entries(refused))
    assert.equal(suiteResult(text, "/w"), null, label);
});

test("after a full run that failed, --after-full runs what changed and what failed there, and the release accepts its stamp", () => {
  const dir = fs.realpathSync(scratch());
  try {
    const git = (...args) =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
        {
          cwd: dir,
          encoding: "utf8",
        },
      ).trim();
    const write = (file, text, mode) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text, { mode });
    };
    const commit = () => {
      git("add", ".");
      git("commit", "--quiet", "-m", "x");
      return git("rev-parse", "HEAD");
    };
    for (const file of [
      "scripts/gate.mjs",
      "scripts/gate-plan.mjs",
      "scripts/heavy-lock.mjs",
      "scripts/pack-checks.mjs",
      "scripts/db-suite-plan.mjs",
      "scripts/db-suites.mjs",
      "scripts/db-suite-durations.json",
      "scripts/test-retry-register.mjs",
      "scripts/proof-ledger.mjs",
    ])
      write(file, fs.readFileSync(path.join(root, file), "utf8"));
    write(
      "server/organization-pack.mjs",
      'export const resolvePackId = () => ({ id: "none" });\n',
    );
    // The checks themselves are stand-ins; the unit tests and the build record that they ran.
    for (const file of [
      "check-organization-words",
      "fork-check",
      "audit-ui",
      "ensure-managed-engine",
      "register-css-test-loader",
    ])
      write(`scripts/${file}.mjs`, "");
    for (const name of ["prettier", "eslint"])
      write(`node_modules/.bin/${name}`, "#!/bin/sh\nexit 0\n", 0o755);
    write("node_modules/.bin/pnpm", '#!/bin/sh\necho "$3" >> .ran\n', 0o755);
    write("package.json", "{}\n");
    write(".gitignore", "node_modules/\n.ran\n");
    const unit = (name, pass = true) =>
      `import fs from "node:fs";\nimport test from "node:test";\nimport "../../src/${name}.mjs";\ntest("${name}", () => {\n  fs.appendFileSync(".ran", "${name}\\n");\n  if (!${pass}) throw new Error("red");\n});\n`;
    for (const name of ["touched", "failed", "other", "another"]) {
      write(`src/${name}.mjs`, "export {};\n");
      write(`scripts/tests/${name}.test.mjs`, unit(name));
    }
    git("init", "--quiet", "--initial-branch=main");
    const base = commit();
    const baseTree = git("rev-parse", `${base}^{tree}`);
    write("src/touched.mjs", "export const changed = 1;\n");
    commit();

    const env = {
      ...process.env,
      ATLAS_PROOF: "1",
      // Proof runs start only at night (DG-597); this test may run in the day.
      ATLAS_PROOF_DAYTIME: "1",
      PATH: `${path.join(dir, "node_modules/.bin")}:${process.env.PATH}`,
    };
    // The test runner marks its children; a nested run would then report to it and run nothing.
    for (const name of ["NODE_TEST_CONTEXT", "ATLAS_HEAVY_LOCK_HELD"])
      delete env[name];
    const gate = (from, more = {}) => {
      fs.rmSync(path.join(dir, ".ran"), { force: true });
      const result = spawnSync(
        process.execPath,
        ["scripts/gate.mjs", "--after-full", from],
        { cwd: dir, encoding: "utf8", env: { ...env, ...more } },
      );
      const ran = fs.existsSync(path.join(dir, ".ran"))
        ? fs.readFileSync(path.join(dir, ".ran"), "utf8").trim().split("\n")
        : [];
      return { ...result, ran: ran.sort() };
    };
    const state = path.join(dir, ".git/atlas-gate");
    const log = path.join(dir, "node_modules/full.log");
    const record = (step = "check") => {
      fs.mkdirSync(path.join(state, "failed"), { recursive: true });
      fs.writeFileSync(
        path.join(state, "failed", `full-${baseTree}-${process.version}.json`),
        JSON.stringify({
          command: "--full",
          step,
          log,
          finished: "2026-12-08T10:15:00.000Z",
          cwd: `${dir}/`,
        }),
      );
    };
    const refuses = (pattern, from = base) => {
      const result = gate(from);
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.match(result.stderr, pattern);
      assert.deepEqual(result.ran, []);
    };

    refuses(/No `--full` run is recorded/);
    record("planning:check");
    refuses(/stopped at planning:check, before the unit tests/);
    record();
    refuses(/log of the `--full` run is gone/);
    fs.writeFileSync(log, "not ok 1 - cut off\n");
    refuses(/did not run to their end/);
    fs.writeFileSync(
      log,
      suiteLog(dir, [["scripts/tests/failed.test.mjs", "failed"]]),
    );
    const unmarked = gate(base, { ATLAS_PROOF: "", CI: "" });
    assert.equal(unmarked.status, 2);
    assert.match(unmarked.stderr, /is a proof run/);

    const stamps = path.join(state, "stamps");
    const disk = {
      readdir: (folder) => fs.readdirSync(folder),
      read: (file) => fs.readFileSync(file, "utf8"),
    };
    const stampNow = () =>
      findAfterFullStamp(stamps, git("rev-parse", "HEAD^{tree}"), disk);

    // Still red: no stamp, and the other steps ran all the same.
    write("scripts/tests/failed.test.mjs", unit("failed", false));
    commit();
    const red = gate(base);
    assert.equal(red.status, 1, red.stdout + red.stderr);
    assert.deepEqual(red.ran, ["build", "failed", "touched"]);
    assert.equal(stampNow(), null);

    // The file that failed is back as it was: only the earlier run's failure selects it.
    write("scripts/tests/failed.test.mjs", unit("failed"));
    const head = commit();
    const green = gate(base);
    assert.equal(green.status, 0, green.stdout + green.stderr);
    assert.deepEqual(green.ran, ["build", "failed", "touched"]);
    const stamp = stampNow();
    assert.equal(stamp.head, head);
    assert.deepEqual(stamp.changed, ["src/touched.mjs"]);
    assert.deepEqual(stamp.unitFiles, [
      "scripts/tests/failed.test.mjs",
      "scripts/tests/touched.test.mjs",
    ]);
    assert.equal(stamp.after.commit, base);
    assert.equal(stamp.after.result, "failed");
    assert.equal(stamp.after.pass, 39);
    assert.equal(stamp.after.tests, 40);
    assert.deepEqual(stamp.after.failedFiles, [
      "scripts/tests/failed.test.mjs",
    ]);
    assert.equal(findFullStamp(stamps, stamp.tree, disk), null);

    // A toolchain change needs the whole suite: refused, never run in its place.
    write("package.json", '{"private":true}\n');
    const toolchain = commit();
    refuses(/needs the whole unit suite \(package\.json\)/);
    git("checkout", "--quiet", head);
    refuses(/is not an ancestor of HEAD/, toolchain);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a heavy run started outside the gate waits for the machine-wide lock", async () => {
  const dir = scratch();
  try {
    execFileSync("git", ["init", "--quiet"], { cwd: dir });
    const lock = path.join(dir, ".git/atlas-gate/heavy.lock");
    const release = await acquireLock(lock, { label: "busy gate" });
    const marker = path.join(dir, "ran.txt");
    // Proof runs start only at night (DG-597); this test may run in the day.
    const env = { ...process.env, ATLAS_PROOF: "1", ATLAS_PROOF_DAYTIME: "1" };
    delete env.ATLAS_HEAVY_LOCK_HELD;
    const child = spawn(
      process.execPath,
      [
        path.join(root, "scripts/heavy-run.mjs"),
        "pnpm test",
        "--",
        process.execPath,
        "-e",
        `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x")`,
      ],
      { cwd: dir, env },
    );
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    const closed = new Promise((resolve) => child.on("close", resolve));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.match(output, /pnpm test: waiting for `busy gate`/);
    assert.equal(fs.existsSync(marker), false);
    release();
    assert.equal(await closed, 0);
    assert.equal(fs.existsSync(marker), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("DG-597: the test supervisor's proof run starts only from 22:00 to 07:00, unless the owner said yes", () => {
  const at = (hour, minute = 0) => new Date(2026, 11, 18, hour, minute);
  const mark = { ATLAS_PROOF: "1" };
  for (const now of [at(7), at(12), at(21, 59)])
    assert.match(
      proofRefusal("The whole walk", mark, now),
      /proof runs start only from 22:00 to 07:00/,
    );
  for (const now of [at(22), at(23, 30), at(0), at(6, 59)])
    assert.equal(proofRefusal("The whole walk", mark, now), null);
  assert.equal(
    proofRefusal(
      "The whole walk",
      { ...mark, ATLAS_PROOF_DAYTIME: "1" },
      at(12),
    ),
    null,
  );
  // A run under a proof run's lock, and CI, are not new proof runs.
  for (const env of [{ ATLAS_HEAVY_LOCK_HELD: "1" }, { CI: "true" }])
    assert.equal(proofRefusal("The whole walk", env, at(12)), null);
  // A focused run is never refused, day or night.
  assert.equal(proofRefusal(null, mark, at(12)), null);
  assert.equal(inProofWindow(at(12)), false);
  assert.equal(proofMayStart({}, at(23)), true);
  assert.equal(proofMayStart({}, at(9)), false);
  assert.equal(proofMayStart({ ATLAS_PROOF_DAYTIME: "1" }, at(9)), true);
});

test("only a named proof run is refused, and never with the test supervisor's mark", () => {
  const unmarked = {};
  const night = new Date(2026, 11, 18, 23);
  assert.equal(proofRefusal(null, unmarked), null);
  assert.equal(proofRefusal("", unmarked), null);
  assert.match(
    proofRefusal("The whole walk", unmarked),
    /only the test supervisor/,
  );
  for (const env of [
    { ATLAS_PROOF: "1" },
    { ATLAS_HEAVY_LOCK_HELD: "1" },
    { CI: "true" },
  ])
    assert.equal(proofRefusal("The whole walk", env, night), null);
});

test("a proof run started without the test supervisor's mark is refused before it queues", () => {
  const dir = scratch();
  try {
    execFileSync("git", ["init", "--quiet"], { cwd: dir });
    const marker = path.join(dir, "ran.txt");
    const env = { ...process.env };
    for (const name of ["ATLAS_PROOF", "ATLAS_HEAVY_LOCK_HELD", "CI"])
      delete env[name];
    const script = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x")`;
    const refused = spawnSync(
      process.execPath,
      [
        path.join(root, "scripts/heavy-run.mjs"),
        "pnpm test",
        "--",
        process.execPath,
        "-e",
        script,
      ],
      { cwd: dir, env, encoding: "utf8" },
    );
    assert.equal(refused.status, 2);
    assert.match(
      refused.stderr,
      /`pnpm test` \(the whole suite\) is a proof run/,
    );
    assert.equal(fs.existsSync(marker), false);
    assert.equal(
      fs.existsSync(path.join(dir, ".git/atlas-gate/heavy.lock")),
      false,
    );

    for (const args of [
      ["--full"],
      ["--db", "all"],
      ["--walk"],
      // DG-597: a parallel walk is a proof run even with --only.
      ["--walk", "--", "--shards", "2", "--only", "beaWalk"],
    ]) {
      const gate = spawnSync(
        process.execPath,
        [path.join(root, "scripts/gate.mjs"), ...args],
        {
          cwd: root,
          env,
          encoding: "utf8",
        },
      );
      assert.equal(gate.status, 2, args.join(" "));
      assert.match(
        gate.stderr,
        /is a proof run: only the test supervisor/,
        args.join(" "),
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a unit-test run starts only a share of the cores' test files at once", () => {
  // Two slot runs on 16 cores: four each, eight together, half the machine.
  assert.equal(testConcurrency({ cores: 16, slots: 2, heavy: false }), 4);
  // The whole suite holds the lock but shares the machine with the owner's work: a quarter.
  assert.equal(testConcurrency({ cores: 16, slots: 2, heavy: true }), 4);
  // A small machine still runs one file at a time, never none.
  assert.equal(testConcurrency({ cores: 2, slots: 2, heavy: false }), 1);
  assert.equal(testConcurrency({ cores: 1, slots: 0, heavy: true }), 1);
  // The override wins; a nonsense one is ignored.
  assert.equal(
    testConcurrency({ cores: 16, slots: 2, heavy: false, override: "12" }),
    12,
  );
  assert.equal(
    testConcurrency({ cores: 16, slots: 2, heavy: false, override: "x" }),
    4,
  );
  // The gate passes it to node --test.
  const source = fs.readFileSync(path.join(root, "scripts/gate.mjs"), "utf8");
  assert.match(source, /--test-concurrency=\$\{testConcurrency\(/);
});

test("a heavy run keeps a Mac awake until it exits, and runs on where it cannot", () => {
  // The night run of 2026-11-20 slept and woke for an hour: the DB run took 64 minutes and two
  // suites failed on the clock jumps alone.
  const calls = [];
  const keeper = { on: () => keeper, unref: () => calls.push("unref") };
  const spawn = (cmd, args, options) => {
    calls.push({ cmd, args, options });
    return keeper;
  };
  assert.equal(keepAwake(4242, { platform: "darwin", spawn }), true);
  assert.deepEqual(calls[0], {
    cmd: "caffeinate",
    args: ["-ims", "-w", "4242"],
    options: { stdio: "ignore", detached: true },
  });
  assert.equal(calls[1], "unref", "the keeper never holds the run open");

  calls.length = 0;
  assert.equal(keepAwake(4242, { platform: "linux", spawn }), false);
  assert.deepEqual(calls, [], "nothing to keep awake off a Mac");

  const missing = () => {
    throw new Error("spawn caffeinate ENOENT");
  };
  assert.equal(keepAwake(4242, { platform: "darwin", spawn: missing }), false);

  // Both ways of taking the heavy lock start it.
  for (const file of ["scripts/gate.mjs", "scripts/heavy-lock.mjs"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.match(source, /ATLAS_HEAVY_LOCK_HELD = "1";\s*keepAwake\(\);/, file);
  }
});

test("owner decision 2026-12-21: a whole walk runs at most once a night and only after an app change; a fix in tests alone is proven by --only", () => {
  const dir = scratch();
  try {
    const git = (...args) =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
        {
          cwd: dir,
          encoding: "utf8",
        },
      ).trim();
    fs.mkdirSync(path.join(dir, "scripts/tests"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    for (const file of [
      "scripts/gate.mjs",
      "scripts/gate-plan.mjs",
      "scripts/heavy-lock.mjs",
      "scripts/pack-checks.mjs",
      "scripts/db-suite-plan.mjs",
      "scripts/db-suites.mjs",
      "scripts/db-suite-durations.json",
      "scripts/test-retry-register.mjs",
      "scripts/proof-ledger.mjs",
    ])
      fs.copyFileSync(path.join(root, file), path.join(dir, file));
    // The fake walk counts its runs and exits with the code it is given.
    fs.writeFileSync(
      path.join(dir, "scripts/tests/managed-e2e-browser.mjs"),
      'import fs from "node:fs";\nfs.appendFileSync(process.env.WALK_RUNS, "run\\n");\nif (process.env.WALK_EXIT === "1") console.error("WALK FAILED STEPS: keysWalk");\nprocess.exit(Number(process.env.WALK_EXIT));\n',
    );
    fs.writeFileSync(path.join(dir, "src/app.mjs"), "export const app = 1;\n");
    fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
    git("init", "--quiet", "--initial-branch=main");
    const commit = () => {
      git("add", ".");
      git("commit", "--quiet", "-m", "x");
      return git("rev-parse", "HEAD");
    };
    const first = commit();
    // Outside the repository: a new file there would change the tree it tests.
    const runs = `${dir}-runs.log`;
    const ledger = path.join(dir, ".git/atlas-gate/proof-ledger.json");
    const readLedger = () => JSON.parse(fs.readFileSync(ledger, "utf8"));
    const hoursAgo = (hours) => {
      const entry = readLedger();
      entry.walk.started = new Date(Date.now() - hours * 3600000).toISOString();
      fs.writeFileSync(ledger, JSON.stringify(entry));
    };
    const gate = (exit, args = [], more = {}) => {
      const result = spawnSync(
        process.execPath,
        ["scripts/gate.mjs", "--walk", ...args],
        {
          cwd: dir,
          encoding: "utf8",
          env: {
            ...process.env,
            ATLAS_PROOF: "1",
            ATLAS_PROOF_DAYTIME: "1",
            ATLAS_PROOF_REPEAT: "",
            CI: "",
            WALK_RUNS: runs,
            WALK_EXIT: String(exit),
            ...more,
          },
        },
      );
      const count = fs.existsSync(runs)
        ? fs.readFileSync(runs, "utf8").split("\n").filter(Boolean).length
        : 0;
      return {
        code: result.status,
        output: result.stdout + result.stderr,
        count,
      };
    };

    // The night's whole walk ran and was red: it is on record with its commit.
    const red = gate(1);
    assert.equal(red.code, 1, red.output);
    assert.equal(red.count, 1);
    assert.equal(readLedger().walk.head, first);
    assert.equal(readLedger().walk.result, "red");

    // The failed step is fixed in its test alone: the next night has nothing to walk.
    fs.writeFileSync(
      path.join(dir, "scripts/tests/managed-e2e-browser.mjs"),
      fs.readFileSync(
        path.join(dir, "scripts/tests/managed-e2e-browser.mjs"),
        "utf8",
      ) + "// fixed\n",
    );
    fs.writeFileSync(path.join(dir, "docs.md"), "notes\n");
    // A change to how the proof runs is not a change the proof must cover.
    fs.appendFileSync(path.join(dir, "scripts/gate.mjs"), "// tuned\n");
    commit();
    hoursAgo(13);
    const testOnly = gate(0);
    assert.equal(testOnly.code, 2, testOnly.output);
    assert.equal(testOnly.count, 1);
    assert.match(testOnly.output, /nothing in the app changed since/);
    assert.match(testOnly.output, /pnpm gate --walk -- --only/);
    // Running only what failed is how such a fix is proven, and it is never refused.
    const only = gate(0, ["--", "--only", "keysWalk"]);
    assert.equal(only.code, 0, only.output);
    assert.equal(only.count, 2);

    // The app changed, but the last whole walk was an hour ago: at most one a night.
    fs.writeFileSync(path.join(dir, "src/app.mjs"), "export const app = 2;\n");
    const second = commit();
    hoursAgo(1);
    const sameNight = gate(0);
    assert.equal(sameNight.code, 2, sameNight.output);
    assert.equal(sameNight.count, 2);
    assert.match(sameNight.output, /at most one a night/);

    // The next night, with the app changed, it runs and goes on record.
    hoursAgo(13);
    const next = gate(0);
    assert.equal(next.code, 0, next.output);
    assert.equal(next.count, 3);
    assert.equal(readLedger().walk.head, second);
    assert.equal(readLedger().walk.result, "green");

    // Only the owner's explicit yes for one run starts another the same night.
    const yes = gate(0, ["--force"], { ATLAS_PROOF_REPEAT: "1" });
    assert.equal(yes.code, 0, yes.output);
    assert.equal(yes.count, 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(`${dir}-runs.log`, { force: true });
  }
});
