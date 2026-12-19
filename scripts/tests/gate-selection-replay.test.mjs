/**
 * DG-597: the tools that check the gate's test selection against real runs.
 *
 * - The replay explains each of today's picks by its chain of files, and a trace judges a drop
 *   by the files the test really loaded, read, listed or ran.
 * - The trace preload records what a process loads and reads, only when ATLAS_TEST_TRACE asks.
 * - The start-up timing sorts test files by what they start.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildGraph } from "../gate-plan.mjs";
import {
  chainTo,
  commitChange,
  readTraces,
  traceTouches,
} from "../gate-selection-replay.mjs";
import { pastTime, spread, testClass } from "../test-startup-timing.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("a commit's name-status list splits into changed and deleted files", () => {
  assert.deepEqual(
    commitChange(["M", "src/a.ts", "D", "src/b.ts", "A", "src/c.ts"]),
    { changed: ["src/a.ts", "src/c.ts"], deleted: ["src/b.ts"] },
  );
});

test("the chain names each file from the change to the test, and a folder it names", () => {
  const files = {
    "src/a.ts": "export const a = 1;",
    "src/b.ts": 'import { a } from "./a";',
    "scripts/tests/b.test.mjs": 'await load("/src/b.ts");',
    "scripts/tests/folder.test.mjs": 'read("src/data/");',
    "src/data/x.json": "{}",
  };
  const graph = buildGraph(Object.keys(files), (file) => files[file]);
  assert.deepEqual(chainTo(graph, ["src/a.ts"], "scripts/tests/b.test.mjs"), [
    "src/a.ts",
    "src/b.ts",
    "scripts/tests/b.test.mjs",
  ]);
  assert.deepEqual(
    chainTo(graph, ["src/data/x.json"], "scripts/tests/folder.test.mjs"),
    ["src/data/x.json", "scripts/tests/folder.test.mjs (names src/data/)"],
  );
  assert.equal(
    chainTo(graph, ["src/data/x.json"], "scripts/tests/b.test.mjs"),
    null,
  );
});

test("a trace touches a changed file it loaded, read, ran or listed the folder of", () => {
  const trace = {
    loads: ["src/a.ts"],
    reads: ["tests/fixtures/x.md"],
    lists: ["server/managed/migrations"],
    probes: ["src/never.ts"],
    spawns: ["scripts/tool.mjs"],
  };
  assert.deepEqual(
    traceTouches(trace, [
      "src/a.ts",
      "tests/fixtures/x.md",
      "scripts/tool.mjs",
      "server/managed/migrations/150-new.sql",
    ]),
    [
      "src/a.ts",
      "tests/fixtures/x.md",
      "scripts/tool.mjs",
      "server/managed/migrations/150-new.sql",
    ],
  );
  // A probe (exists, stat) and a file below a listed folder's own folders are not touched.
  assert.deepEqual(
    traceTouches(trace, [
      "src/never.ts",
      "server/managed/migrations/sub/x.sql",
    ]),
    [],
  );
});

test("the trace preload records loads, reads, listings and spawns, and only when asked", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-trace-"));
  try {
    const script = [
      'import fs from "node:fs";',
      'import { readFileSync } from "node:fs";',
      'import { spawnSync } from "node:child_process";',
      'await import("./scripts/gate-plan.mjs");',
      'readFileSync("package.json", "utf8");',
      'await fs.promises.readFile("tsconfig.json", "utf8");',
      'fs.readdirSync("scripts/history-checks");',
      'fs.existsSync("src/not-there.ts");',
      'spawnSync(process.execPath, ["scripts/pack-checks.mjs", "--help"], { stdio: "ignore", env: {} });',
    ].join("\n");
    const run = (env) =>
      spawnSync(
        process.execPath,
        [
          "--import",
          "./scripts/test-trace.mjs",
          "--input-type=module",
          "-e",
          script,
        ],
        { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" },
      );
    const off = run({ ATLAS_TEST_TRACE: "" });
    assert.equal(off.status, 0, off.stderr);
    assert.deepEqual(fs.readdirSync(dir), []);
    const traced = run({ ATLAS_TEST_TRACE: path.join(dir, "one") });
    assert.equal(traced.status, 0, traced.stderr);
    const traces = fs.readdirSync(path.join(dir, "one"));
    assert.equal(traces.length, 1);
    const trace = JSON.parse(
      fs.readFileSync(path.join(dir, "one", traces[0]), "utf8"),
    );
    assert.ok(trace.loads.includes("scripts/gate-plan.mjs"));
    assert.ok(trace.loads.includes("scripts/pack-checks.mjs"));
    assert.ok(trace.reads.includes("package.json"));
    assert.ok(trace.reads.includes("tsconfig.json"));
    assert.ok(trace.lists.includes("scripts/history-checks"));
    assert.ok(trace.probes.includes("src/not-there.ts"));
    assert.ok(!trace.reads.includes("src/not-there.ts"));
    assert.ok(trace.spawns.includes("scripts/pack-checks.mjs"));
    // The replay merges one test's traces under its run folder and names the test.
    fs.writeFileSync(
      path.join(dir, "one", "run.json"),
      JSON.stringify({ test: "scripts/tests/x.test.mjs", exit: 0 }),
    );
    const merged = readTraces(dir).get("scripts/tests/x.test.mjs");
    assert.ok(merged.reads.includes("package.json"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("start-up classes follow what a test file starts, and a sample spreads over the list", () => {
  assert.equal(
    testClass('import { ssrTestServer } from "./helpers/vite-server.mjs";'),
    "vite",
  );
  assert.equal(
    testClass(
      'import { ssrTestServer } from "./helpers/vite-server.mjs";\nimport { JSDOM } from "jsdom";',
    ),
    "vite+jsdom",
  );
  assert.equal(
    testClass('import { editorDom } from "./helpers/editor-dom.mjs";'),
    "jsdom",
  );
  assert.equal(testClass('import assert from "node:assert";'), "plain");
  assert.deepEqual(spread([1, 2, 3, 4, 5, 6, 7, 8], 4), [1, 3, 5, 7]);
  assert.deepEqual(spread([1, 2], 4), [1, 2]);
});

test("the timing run's stop time is a local time of day", () => {
  const at = (hours, minutes) => new Date(2026, 11, 19, hours, minutes);
  assert.equal(pastTime(null, at(23, 0)), false);
  assert.equal(pastTime("21:40", at(21, 39)), false);
  assert.equal(pastTime("21:40", at(21, 40)), true);
  assert.equal(pastTime("21:40", at(22, 5)), true);
});
