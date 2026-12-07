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
  testConcurrency,
  treeHash,
} from "../gate-plan.mjs";
import { keepAwake, proofRefusal } from "../heavy-lock.mjs";
import { historyCheckFiles } from "../pack-checks.mjs";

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

test("a heavy run started outside the gate waits for the machine-wide lock", async () => {
  const dir = scratch();
  try {
    execFileSync("git", ["init", "--quiet"], { cwd: dir });
    const lock = path.join(dir, ".git/atlas-gate/heavy.lock");
    const release = await acquireLock(lock, { label: "busy gate" });
    const marker = path.join(dir, "ran.txt");
    const env = { ...process.env, ATLAS_PROOF: "1" };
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

test("only a named proof run is refused, and never with the test supervisor's mark", () => {
  const unmarked = {};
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
    assert.equal(proofRefusal("The whole walk", env), null);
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

    for (const args of [["--full"], ["--db", "all"], ["--walk"]]) {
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
