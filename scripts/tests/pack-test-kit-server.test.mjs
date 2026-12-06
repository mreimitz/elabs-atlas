// The pack test kit's pack server (test-kit/server.mjs, docs/organization-pack.md, "Pack
// server", DG-529): testServer() keeps its 1.0 behaviour, testServer({ id, env }) installs the
// build's pack plugin for that pack, servers for two packs coexist, and runCheckModule runs only a
// module of the pack's own checks folder. The builder-shaped tree test adds a temporary test
// pack to a copy of the tree, never to this checkout (other tests read every pack of pack/).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as kit from "../../test-kit/index.mjs";
import { builderTreeFiles } from "./helpers/builder-tree.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const { PackTestKitError, testServer } = kit;
const root = fileURLToPath(new URL("../../", import.meta.url));
const neutral = JSON.parse(
  readFileSync(join(root, "pack/neutral/pack.json"), "utf8"),
);

/** The façade pin (the published Vite façades and their export names). */
async function facadePin() {
  return (
    await import(
      pathToFileURL(
        join(
          root,
          "scripts/tests/helpers/pack-test-kit-exports/surfaces-vite.mjs",
        ),
      ).href
    )
  ).default.surfaces;
}

/** The published names of SERVER_MODULES: the four 1.0 names, then each façade (since 1.1.0). */
const PUBLISHED_1_0 = [
  "kind-chrome",
  "release-notes",
  "tree-starters-entry",
  "marketecture-entry",
];

test("testServer() keeps its 1.0 behaviour: loads a published source module, refuses others", async () => {
  const facades = Object.keys(await facadePin());
  assert.ok(facades.length > 0, "the kit publishes Vite façades");
  const published = [...PUBLISHED_1_0, ...facades].join(", ");
  for (const options of [undefined, {}]) {
    const server = await testServer(options);
    try {
      const notes = await server.load("release-notes");
      assert.ok(Object.keys(notes).length > 0, "release-notes loads");
      assert.throws(
        () => server.load("no-such-module"),
        (error) =>
          error instanceof PackTestKitError &&
          error.message ===
            `Pack test kit: server module "no-such-module" is not published (published: ${published})`,
      );
    } finally {
      await server.close();
    }
  }
});

test("testServer() loads a façade that reads virtual:atlas-pack with the active pack", async () => {
  const server = await testServer();
  try {
    const theme = await server.load("theme-ui");
    const active = (await kit.loadPack()).manifest;
    assert.equal(theme.productName, active.product.name);
    assert.ok(
      Object.keys(await server.load("kind-chrome")).length > 0,
      "a 1.0 name still loads beside the façades",
    );
  } finally {
    await server.close();
  }
});

test("testServer({ id }) and testServer({ env }) load a module reading virtual:atlas-pack with that pack", async () => {
  for (const options of [
    { id: "neutral" },
    { env: { ...process.env, ATLAS_PACK: "neutral" } },
    { id: "neutral", env: {} },
  ]) {
    const server = await testServer(options);
    try {
      const theme = await server.load("theme-ui");
      assert.equal(
        theme.productName,
        neutral.product.name,
        JSON.stringify(options),
      );
      assert.equal(
        theme.organizationName,
        neutral.organization.name,
        JSON.stringify(options),
      );
      assert.ok(Object.keys(await server.load("release-notes")).length > 0);
    } finally {
      await server.close();
    }
  }
});

test("testServer refuses an argument that is not a pack id or an env object, and a pack the checkout lacks", async () => {
  for (const options of [
    { id: "../neutral" },
    { id: "" },
    { id: 7 },
    { id: "Neutral" },
    { env: null },
    { env: "neutral" },
  ])
    await assert.rejects(
      testServer(options),
      (error) =>
        error instanceof PackTestKitError &&
        /^Pack test kit: testServer\(\{ (?:id|env) \}\): (?:".*" is not a pack id|env is not an object)$/.test(
          error.message,
        ),
      JSON.stringify(options),
    );
  await assert.rejects(
    testServer({ id: "kit-no-such-pack" }),
    (error) =>
      error.message.includes("kit-no-such-pack") &&
      !error.message.includes("planned"),
  );
});

test("runCheckModule runs a module of the pack's checks folder with that pack active", async () => {
  const out = await kit.runCheckModule(
    join(root, "pack/neutral/checks/organization-name.test.mjs"),
    { id: "neutral" },
  );
  assert.match(out, /^# pass [1-9]/m);
  assert.match(out, /^# fail 0$/m);
  const url = pathToFileURL(
    join(root, "pack/neutral/checks/organization-name.test.mjs"),
  );
  assert.match(await kit.runCheckModule(url, { id: "neutral" }), /^# fail 0$/m);
});

test("runCheckModule refuses a file outside the pack's checks folder", async () => {
  const check = join(root, "pack/neutral/checks/organization-name.test.mjs");
  for (const [file, options] of [
    [join(root, "pack/neutral/pack.json"), { id: "neutral" }],
    [join(root, "pack/neutral/checks/../pack.json"), { id: "neutral" }],
    [
      join(root, "pack/neutral/checks/no-such-check.test.mjs"),
      { id: "neutral" },
    ],
    [join(root, "pack/neutral/checks/fixtures"), { id: "neutral" }],
    [
      join(root, "scripts/tests/pack-test-kit-server.test.mjs"),
      { id: "neutral" },
    ],
    [check, { id: "kit-no-such-pack" }],
    [check, { id: "../neutral" }],
    [check, {}],
    [check, undefined],
    ["", { id: "neutral" }],
    [7, { id: "neutral" }],
  ])
    await assert.rejects(
      kit.runCheckModule(file, options),
      (error) =>
        error instanceof PackTestKitError &&
        /^Pack test kit: runCheckModule(?:\(\{ id \}\))?: (?:".*" is not a pack id|.* is not a module of pack\/[a-z-]+\/checks\/|the file is not a path or URL)$/.test(
          error.message,
        ),
      `${file} ${JSON.stringify(options)}`,
    );
});

test("after close(), testServer refuses load() of a 1.0 or façade name with PackTestKitError naming it, and an unpublished name as not published", async () => {
  const refusedAfterClose = (name) => (error) =>
    error instanceof PackTestKitError &&
    error.message ===
      `Pack test kit: testServer: load("${name}") after close(); start a new testServer()`;
  const withPack = await testServer({ id: "neutral" });
  await withPack.load("theme-ui");
  await withPack.close();
  assert.throws(() => withPack.load("theme-ui"), refusedAfterClose("theme-ui"));
  const plain = await testServer();
  await plain.load("release-notes");
  await plain.load("theme-ui");
  await plain.close();
  assert.throws(
    () => plain.load("release-notes"),
    refusedAfterClose("release-notes"),
  );
  // Last: before the fix this load started a façade server nobody closed.
  assert.throws(() => plain.load("theme-ui"), refusedAfterClose("theme-ui"));
  assert.throws(
    () => plain.load("no-such-module"),
    (error) =>
      error instanceof PackTestKitError &&
      error.message.includes('"no-such-module" is not published'),
  );
});

test("the kit takes a pack id exactly as the pack loader does (at most 63 characters)", async () => {
  const { resolvePackId } = await import(
    pathToFileURL(join(root, "server/organization-pack.mjs")).href
  );
  const loaderRefuses = (id) => {
    try {
      resolvePackId({ root, env: { ATLAS_PACK: id } });
      return false;
    } catch (error) {
      return /is not a pack id/.test(error.message);
    }
  };
  // A module that does not exist: a pack id the kit takes ends in the "not a module" refusal.
  const missing = join(root, "pack/neutral/checks/no-such-check.mjs");
  const kitRefuses = (id) =>
    kit.runCheckModule(missing, { id }).then(
      () => assert.fail(`${id} ran`),
      (error) => {
        assert.ok(error instanceof PackTestKitError, error.message);
        return /is not a pack id/.test(error.message);
      },
    );
  for (const id of [
    "neutral",
    "a",
    "0a",
    "a-b",
    "a".repeat(63),
    "a".repeat(64),
    "a-".repeat(32),
    "-a",
    "A",
    "a_b",
    "a.b",
    "a/b",
  ])
    assert.equal(await kitRefuses(id), loaderRefuses(id), id);
  const long = "a".repeat(64);
  await assert.rejects(
    testServer({ id: long }),
    (error) =>
      error instanceof PackTestKitError &&
      error.message ===
        `Pack test kit: testServer({ id }): "${long}" is not a pack id`,
  );
});

test("runCheckModule refuses a malformed or non-local file: URL with PackTestKitError", async () => {
  for (const file of [
    "file://remote-host/pack/neutral/checks/organization-name.test.mjs",
    "file:///pack%2Fneutral.mjs",
    "file://[not-a-host/x.mjs",
    new URL("https://example.com/organization-name.test.mjs"),
  ])
    await assert.rejects(
      kit.runCheckModule(file, { id: "neutral" }),
      (error) =>
        error instanceof PackTestKitError &&
        /^Pack test kit: runCheckModule: .* is not a local file: URL \(.+\)$/.test(
          error.message,
        ),
      String(file),
    );
});

test("runCheckModule checks its signal and timeout options and starts no child for an aborted signal", async () => {
  const check = join(root, "pack/neutral/checks/organization-name.test.mjs");
  for (const [options, message] of [
    [
      { id: "neutral", signal: {} },
      "runCheckModule({ signal }): signal is not an AbortSignal",
    ],
    ...[0, -1, 1.5, "5000", Infinity, 2 ** 31].map((timeout) => [
      { id: "neutral", timeout },
      "runCheckModule({ timeout }): timeout is not a positive whole number of milliseconds",
    ]),
    [{ id: "neutral", timeOut: 5 }, 'runCheckModule: unknown option "timeOut"'],
    [null, "runCheckModule: the options are not an object"],
  ])
    await assert.rejects(
      kit.runCheckModule(check, options),
      (error) =>
        error instanceof PackTestKitError &&
        error.message === `Pack test kit: ${message}`,
      JSON.stringify(options),
    );
  const reason = new Error("aborted before the run");
  await assert.rejects(
    kit.runCheckModule(check, {
      id: "neutral",
      signal: AbortSignal.abort(reason),
    }),
    (error) => error === reason,
  );
});

test("concurrent runCheckModule runs share one exit listener and raise no MaxListenersExceededWarning", () => {
  // In a fresh process, so its warnings and exit listeners are the runs' alone. Thirteen runs
  // start at once (one past Node's default of ten listeners, with room); each is aborted at once.
  const RUNS = 13;
  const probe = `
const kit = await import(${JSON.stringify(pathToFileURL(join(root, "test-kit/index.mjs")).href)});
const warnings = [];
process.on("warning", (warning) => warnings.push(warning.name));
const before = process.listenerCount("exit");
const controller = new AbortController();
const reason = new Error("kit-probe concurrent abort");
const runs = [];
for (let i = 0; i < ${RUNS}; i++)
  runs.push(kit.runCheckModule(${JSON.stringify(join(root, "pack/neutral/checks/organization-name.test.mjs"))}, { id: "neutral", signal: controller.signal }));
const during = process.listenerCount("exit");
controller.abort(reason);
const settled = await Promise.allSettled(runs);
await new Promise((done) => setImmediate(done));
console.log(JSON.stringify({
  growth: during - before,
  aborted: settled.filter((run) => run.status === "rejected" && run.reason === reason).length,
  warnings,
}));
`;
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", probe],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout.trim().split("\n").at(-1));
  assert.equal(out.aborted, RUNS, "every run started and ended on the abort");
  assert.ok(
    out.growth <= 1,
    `the exit listeners grew by ${out.growth} for ${RUNS} concurrent runs`,
  );
  assert.deepEqual(
    out.warnings.filter((name) => name === "MaxListenersExceededWarning"),
    [],
  );
  assert.doesNotMatch(run.stderr, /MaxListenersExceededWarning/);
});

// --- The Vite façades ---------------------------------------------------------------------------

test("fit-cases' fitGraphs finds dialect fixtures as the kit's fixtures do, not below the caller's root", async () => {
  const server = await ssrTestServer(root);
  try {
    const load = (path) => server.ssrLoadModule(join(root, path));
    const cases = await load("test-kit/surfaces/fit-cases.mjs");
    const names = ["sequence-min", "sequence-full"];
    const nowhere = join(tmpdir(), "atlas-kit-no-such-root") + "/";
    assert.equal(existsSync(nowhere), false);
    const graphs = await cases.fitGraphs(load, nowhere, names);
    assert.deepEqual(Object.keys(graphs), names);
    for (const name of names)
      assert.ok(graphs[name].nodes.length > 0, `${name} has nodes`);
    assert.deepEqual(graphs, await cases.fitGraphs(load, root, names));
  } finally {
    await server.close();
  }
});

// --- The builder-shaped tree -------------------------------------------------------------------

/**
 * A copy of the builder tree (scripts/tests/helpers/builder-tree.mjs: the tracked files the
 * image's `source` and `builder` stages copy) in a new temporary folder (`work/app`), with the
 * kit's data staged as the `test-kit-data` stage does and this checkout's node_modules linked in;
 * the caller removes `work`.
 */
async function builderTree() {
  const data = await import("../../test-kit/data.mjs");
  const files = builderTreeFiles();
  for (const file of [
    "test-kit/server.mjs",
    "test-kit/surfaces/vite.mjs",
    "server/organization-pack-plugin.mjs",
    "scripts/register-css-test-loader.mjs",
  ])
    assert.ok(files.includes(file), `${file} is in the builder tree`);
  const work = mkdtempSync(join(tmpdir(), "atlas-kit-server-tree-"));
  const tree = join(work, "app");
  try {
    for (const file of files) {
      mkdirSync(dirname(join(tree, file)), { recursive: true });
      cpSync(join(root, file), join(tree, file));
    }
    data.stageData(join(tree, data.STAGED_DATA));
    symlinkSync(join(root, "node_modules"), join(tree, "node_modules"), "dir");
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
  return { work, tree };
}

/** The fit-cases graphs the builder-shaped tree builds (a static one and two dialect fixtures). */
const FIT_NAMES = ["architecture", "sequence-min", "sequence-full"];

/** Run in the tree with the kit's test loader; prints what the pack server did there. */
const TREE_PROBE = `
import { join } from "node:path";
const tree = process.cwd();
const kit = await import("@atlas/pack-test-kit");
const { VITE_SURFACES } = await import("./test-kit/surfaces/vite.mjs");
const out = { products: [], surfaces: {}, refusals: {} };
const servers = await Promise.all([
  kit.testServer({ id: "neutral" }),
  kit.testServer({ id: "kit-probe" }),
]);
try {
  for (const [id, server] of [["neutral", servers[0]], ["kit-probe", servers[1]], ["neutral", servers[0]]]) {
    const theme = await server.load("theme-ui");
    out.products.push([id, theme.productName, theme.organizationName]);
  }
} finally {
  await Promise.all(servers.map((server) => server.close()));
}
const server = await kit.testServer();
try {
  for (const name of Object.keys(VITE_SURFACES))
    out.surfaces[name] = Object.keys(await server.load(name)).sort();
  out.active = (await server.load("theme-ui")).productName;
  // fit-cases' fitGraphs with only what the kit gives: the diagram façade's compileText, and a
  // root that does not exist (fitGraphs reads the fixtures the kit's fixtures read).
  const cases = await server.load("fit-cases");
  const { compileText } = await server.load("diagram");
  const load = async (path) => {
    if (path !== "src/state/compile-text.ts") throw new Error("fitGraphs loaded " + path);
    return { compileText };
  };
  out.fit = await cases.fitGraphs(load, join(tree, "no-such-root") + "/", ${JSON.stringify(FIT_NAMES)});
} finally {
  await server.close();
}
out.check = [];
for (const id of ["kit-probe", "neutral"])
  out.check.push(JSON.parse(await kit.runCheckModule(join(tree, "pack", id, "checks/probe.mjs"), { id })));
for (const [file, id] of [
  ["pack/kit-probe/checks/escape.mjs", "kit-probe"],
  ["pack/kit-probe/checks/probe.mjs", "neutral"],
  ["pack/neutral/checks/probe.mjs", "kit-probe"],
])
  out.refusals[file + " " + id] = await kit.runCheckModule(join(tree, file), { id }).then(
    () => "ran",
    (error) => (error instanceof kit.PackTestKitError ? "refused" : error.message),
  );
console.log(JSON.stringify(out));
`;

/** The temporary test pack's check: which pack the module sees. */
const PROBE_CHECK = `import { loadPack } from "@atlas/pack-test-kit";
const pack = await loadPack();
console.log(JSON.stringify({ env: process.env.ATLAS_PACK, id: pack.id, product: pack.manifest.product.name }));
`;

test("in a builder-shaped tree, every façade loads, fit-cases' fitGraphs builds its graphs, and servers for two packs coexist", async () => {
  const pin = await facadePin();
  assert.ok(Object.keys(pin).length > 0, "the kit publishes Vite façades");
  const { work, tree } = await builderTree();
  try {
    // The temporary test pack: the neutral pack under another id, product and organization.
    const probe = join(tree, "pack/kit-probe");
    cpSync(join(tree, "pack/neutral"), probe, { recursive: true });
    const manifest = {
      ...neutral,
      id: "kit-probe",
      organization: { name: "Kit Probe Org", shortName: "Kit Probe" },
      product: { ...neutral.product, name: "Kit Probe" },
      theme: { ...neutral.theme, storagePrefix: "kit-probe" },
    };
    writeFileSync(join(probe, "pack.json"), JSON.stringify(manifest, null, 2));
    // The builder copies no *.test.* file: each pack gets a plain check module.
    for (const id of ["neutral", "kit-probe"]) {
      mkdirSync(join(tree, "pack", id, "checks"), { recursive: true });
      writeFileSync(join(tree, "pack", id, "checks/probe.mjs"), PROBE_CHECK);
    }
    symlinkSync("../pack.json", join(probe, "checks/escape.mjs"));
    const env = { ...process.env };
    delete env.ATLAS_PACK;
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "./scripts/register-css-test-loader.mjs",
        "--input-type=module",
        "--eval",
        TREE_PROBE,
      ],
      { cwd: tree, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout.trim().split("\n").at(-1));
    assert.deepEqual(out.products, [
      ["neutral", neutral.product.name, neutral.organization.name],
      ["kit-probe", "Kit Probe", "Kit Probe Org"],
      ["neutral", neutral.product.name, neutral.organization.name],
    ]);
    assert.deepEqual(
      out.surfaces,
      pin,
      "every façade exports exactly its pinned names",
    );
    assert.equal(
      out.active,
      "Kit Probe",
      "testServer() loads façades with the active pack",
    );
    // fitGraphs works in the tree as in this checkout (its graphs are plain data).
    const server = await ssrTestServer(root);
    try {
      const load = (path) => server.ssrLoadModule(join(root, path));
      const cases = await load("test-kit/surfaces/fit-cases.mjs");
      const expected = await cases.fitGraphs(load, root, FIT_NAMES);
      assert.deepEqual(Object.keys(out.fit), FIT_NAMES);
      for (const name of FIT_NAMES)
        assert.ok(out.fit[name].nodes.length > 0, `${name} has nodes`);
      assert.deepEqual(out.fit, JSON.parse(JSON.stringify(expected)));
    } finally {
      await server.close();
    }
    assert.deepEqual(out.check, [
      { env: "kit-probe", id: "kit-probe", product: "Kit Probe" },
      { env: "neutral", id: "neutral", product: neutral.product.name },
    ]);
    assert.deepEqual(out.refusals, {
      "pack/kit-probe/checks/escape.mjs kit-probe": "refused",
      "pack/kit-probe/checks/probe.mjs neutral": "refused",
      "pack/neutral/checks/probe.mjs kit-probe": "refused",
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

/** A check module that never ends: it writes its process id to `KIT_HANG_PID` and waits. */
const HANG_CHECK = `import { writeFileSync } from "node:fs";
if (process.env.KIT_HANG_STUBBORN) process.on("SIGTERM", () => {});
writeFileSync(process.env.KIT_HANG_PID, String(process.pid));
setInterval(() => {}, 1000);
`;

/**
 * Starts a never-ending check through the kit, then exits (or waits to be killed). With
 * `KIT_SPAWNED_PID` it writes the process id of each child it spawns to that file as it spawns it.
 */
const HANG_PARENT = `
import { existsSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const tree = process.cwd();
if (process.env.KIT_SPAWNED_PID) {
  const childProcess = createRequire(join(tree, "probe.cjs"))("node:child_process");
  const spawn = childProcess.spawn;
  childProcess.spawn = (...args) => {
    const child = spawn(...args);
    writeFileSync(process.env.KIT_SPAWNED_PID, String(child.pid));
    return child;
  };
  syncBuiltinESMExports();
}
const kit = await import(pathToFileURL(join(tree, "test-kit/index.mjs")).href);
kit.runCheckModule(join(tree, "pack/kit-probe/checks/hang.mjs"), { id: "kit-probe" }).catch(() => {});
// Killed before the check's process has even started its guard: the check is orphaned at birth.
if (process.env.KIT_HOW === "early") process.kill(process.pid, "SIGKILL");
if (process.env.KIT_HOW === "exit") {
  while (!existsSync(process.env.KIT_HANG_PID)) await new Promise((r) => setTimeout(r, 25));
  process.exit(0);
}
setInterval(() => {}, 1000);
`;

/** Run in the tree: what runCheckModule does with linked folders and with a check that hangs. */
const LIFECYCLE_PROBE = `
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
const tree = process.cwd();
const kit = await import(pathToFileURL(join(tree, "test-kit/index.mjs")).href);
const out = { refusals: {} };
for (const [file, id] of [
  ["pack/kit-link/checks/plain.mjs", "kit-link"],
  ["pack/kit-moved/checks/plain.mjs", "kit-moved"],
  ["pack/kit-probe/checks/plain.mjs", "kit-probe"],
])
  out.refusals[file] = await kit.runCheckModule(join(tree, file), { id }).then(
    (stdout) => stdout.trim(),
    (error) => (error instanceof kit.PackTestKitError ? "refused" : error.message),
  );
const hang = join(tree, "pack/kit-probe/checks/hang.mjs");
const started = [];
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
let runs = 0;
const pidFile = () => (process.env.KIT_HANG_PID = join(tree, "hang-" + ++runs + ".pid"));
async function startedPid(file) {
  for (let i = 0; i < 400; i++) {
    if (existsSync(file)) {
      const pid = Number(readFileSync(file, "utf8"));
      if (pid) return started.push(pid), pid;
    }
    await delay(25);
  }
  throw new Error("hang.mjs did not start");
}
async function gone(pid) {
  for (let i = 0; i < 200; i++) {
    if (!alive(pid)) return true;
    await delay(25);
  }
  return false;
}
const settle = (run) =>
  Promise.race([
    run.then(() => "resolved", (error) => error),
    delay(6000).then(() => "still running"),
  ]);
try {
  const controller = new AbortController();
  const reason = new Error("kit-probe abort");
  let file = pidFile();
  const aborted = kit.runCheckModule(hang, { id: "kit-probe", signal: controller.signal });
  let pid = await startedPid(file);
  controller.abort(reason);
  const abortResult = await settle(aborted);
  out.abort = { reason: abortResult === reason, gone: !alive(pid) };
  file = pidFile();
  process.env.KIT_HANG_STUBBORN = "1";
  // The bound counts from the spawn, so it includes Node's own start-up: under a loaded machine
  // (a gate beside a DB run) that alone passed 300 ms and the check was ended before it wrote its
  // pid. The outcome is observed from the start, so an early end fails the assertions below
  // instead of crashing the probe with an unhandled rejection.
  const timed = settle(kit.runCheckModule(hang, { id: "kit-probe", timeout: 2000 }));
  pid = await startedPid(file);
  const timeoutResult = await timed;
  delete process.env.KIT_HANG_STUBBORN;
  out.timeout = {
    message: timeoutResult instanceof Error ? timeoutResult.message : timeoutResult,
    gone: !alive(pid),
  };
  for (const how of ["exit", "SIGKILL"]) {
    file = pidFile();
    const parent = spawn(process.execPath, ["--input-type=module", "--eval", ${JSON.stringify(HANG_PARENT)}], {
      cwd: tree,
      env: { ...process.env, KIT_HOW: how },
      stdio: "ignore",
    });
    const parentExit = new Promise((resolve) => parent.once("exit", resolve));
    pid = await startedPid(file);
    if (how === "SIGKILL") parent.kill("SIGKILL");
    await parentExit;
    out[how] = await gone(pid);
  }
} finally {
  for (const pid of started) if (alive(pid)) process.kill(pid, "SIGKILL");
}
console.log(JSON.stringify(out));
`;

test("in a builder-shaped tree, runCheckModule refuses linked checks folders and ends a check on abort, timeout and parent exit", async () => {
  const { work, tree } = await builderTree();
  try {
    const plain = 'console.log("plain ran");\n';
    // A checks folder that is a link elsewhere, a pack folder that is a link elsewhere, and the
    // same module in a real checks folder.
    mkdirSync(join(work, "elsewhere/checks"), { recursive: true });
    writeFileSync(join(work, "elsewhere/checks/plain.mjs"), plain);
    mkdirSync(join(tree, "pack/kit-link"));
    symlinkSync(
      join(work, "elsewhere/checks"),
      join(tree, "pack/kit-link/checks"),
      "dir",
    );
    symlinkSync(join(work, "elsewhere"), join(tree, "pack/kit-moved"), "dir");
    mkdirSync(join(tree, "pack/kit-probe/checks"), { recursive: true });
    writeFileSync(join(tree, "pack/kit-probe/checks/plain.mjs"), plain);
    writeFileSync(join(tree, "pack/kit-probe/checks/hang.mjs"), HANG_CHECK);
    const run = spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", LIFECYCLE_PROBE],
      { cwd: tree, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout.trim().split("\n").at(-1));
    assert.deepEqual(out.refusals, {
      "pack/kit-link/checks/plain.mjs": "refused",
      "pack/kit-moved/checks/plain.mjs": "refused",
      "pack/kit-probe/checks/plain.mjs": "plain ran",
    });
    assert.deepEqual(out.abort, { reason: true, gone: true }, "abort");
    assert.deepEqual(
      out.timeout,
      {
        message:
          "runCheckModule: pack/kit-probe/checks/hang.mjs timed out after 2000 ms",
        gone: true,
      },
      "timeout (a check that ignores SIGTERM is killed)",
    );
    assert.equal(out.exit, true, "the parent exits");
    assert.equal(out.SIGKILL, true, "the parent is killed");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

/**
 * Run in the tree: a parent that starts a never-ending check and exits once it runs (the
 * control), and one killed right after starting it, before the check's process has started.
 */
const EARLY_PROBE = `
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const tree = process.cwd();
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
// The check processes last seen alive: this probe's own (its parents spawned them).
const left = [];
const out = {};
try {
  for (const how of ["exit", "early"]) {
    const file = join(tree, how + ".pid");
    const spawnedFile = join(tree, how + ".spawned");
    const parent = spawn(process.execPath, ["--input-type=module", "--eval", ${JSON.stringify(HANG_PARENT)}], {
      cwd: tree,
      env: { ...process.env, KIT_HOW: how, KIT_HANG_PID: file, KIT_SPAWNED_PID: spawnedFile },
      stdio: "ignore",
    });
    await new Promise((resolve) => parent.once("exit", resolve));
    // The parent wrote the check process's id as it spawned it, before it could die.
    const spawned = existsSync(spawnedFile) ? Number(readFileSync(spawnedFile, "utf8")) : 0;
    // The check writes its pid when it runs; give it time to start.
    let pid = 0;
    for (let i = 0; i < 120 && !pid; i++) {
      if (existsSync(file)) pid = Number(readFileSync(file, "utf8"));
      if (!pid) await delay(25);
    }
    const watched = spawned > 0 ? spawned : pid;
    let gone = !watched || !alive(watched);
    for (let i = 0; i < 200 && !gone; i++) {
      await delay(25);
      gone = !alive(watched);
    }
    if (!gone) left.push(watched);
    out[how] = {
      started: Boolean(pid),
      spawned: Number.isInteger(spawned) && spawned > 0,
      sameProcess: !pid || pid === spawned,
      gone,
    };
  }
} finally {
  for (const pid of left) if (alive(pid)) process.kill(pid, "SIGKILL");
}
console.log(JSON.stringify(out));
`;

test("in a builder-shaped tree, a check whose parent dies before the check starts exits by itself (the orphan guard gets the parent's pid from the kit)", async () => {
  // A guard that took its parent from process.ppid at its own start would find the check already
  // handed to another parent and watch that one instead, so the check would never end.
  const { work, tree } = await builderTree();
  try {
    mkdirSync(join(tree, "pack/kit-probe/checks"), { recursive: true });
    writeFileSync(join(tree, "pack/kit-probe/checks/hang.mjs"), HANG_CHECK);
    const run = spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", EARLY_PROBE],
      { cwd: tree, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout.trim().split("\n").at(-1));
    assert.deepEqual(
      out.exit,
      { started: true, spawned: true, sameProcess: true, gone: true },
      "the control: the check starts from this parent and ends when it exits",
    );
    // Whether the check got to run is a race the guard should win; the process was spawned.
    const { started, ...early } = out.early;
    assert.equal(typeof started, "boolean");
    assert.deepEqual(
      early,
      { spawned: true, sameProcess: true, gone: true },
      "the check's process was spawned, and is not left running after its parent died before it started",
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
