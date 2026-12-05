import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const fixtures = new URL("./fixtures/pack-contract-2/acme/", import.meta.url)
  .pathname;
const atlasUrl = new URL("../atlas.mjs", import.meta.url).href;
// A safety net so a regression cannot hang this file; the behaviour under test is the command's own bound.
const SAFETY_NET_MS = 90000;

/** A throwaway repository root whose acme pack holds exactly the given check files. */
function packWithChecks(checks) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-pack-check-"));
  mkdirSync(join(dir, "pack"));
  cpSync(fixtures, join(dir, "pack", "acme"), { recursive: true });
  const checksDir = join(dir, "pack", "acme", "checks");
  rmSync(checksDir, { recursive: true, force: true });
  mkdirSync(checksDir);
  for (const [name, text] of Object.entries(checks))
    writeFileSync(join(checksDir, name), text);
  writeFileSync(
    join(dir, "run.mjs"),
    `import { main } from ${JSON.stringify(atlasUrl)};
const code = await main(process.argv.slice(2), { packRoot: ${JSON.stringify(dir)}, env: process.env });
process.exit(code);
`,
  );
  return dir;
}

/** Run `atlas pack check` in a child, noting when each chunk of output arrived. */
function packCheck(dir, extraArgs = []) {
  return new Promise((resolve) => {
    // Without this the inner `node --test` believes it runs inside this test and skips its files.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const started = Date.now();
    const chunks = [];
    const child = spawn(
      process.execPath,
      [
        pathToFileURL(join(dir, "run.mjs")).pathname,
        "pack",
        "check",
        "--pack",
        "acme",
        ...extraArgs,
      ],
      { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] },
    );
    const note = (chunk) =>
      chunks.push({ at: Date.now() - started, text: chunk.toString("utf8") });
    child.stdout.on("data", note);
    child.stderr.on("data", note);
    const net = setTimeout(() => child.kill("SIGKILL"), SAFETY_NET_MS);
    child.on("close", (code, signal) => {
      clearTimeout(net);
      resolve({
        code,
        signal,
        elapsed: Date.now() - started,
        chunks,
        output: chunks.map((c) => c.text).join(""),
      });
    });
  });
}

test("a check that never settles fails the command within the bound, naming the file and the test", async () => {
  const dir = packWithChecks({
    "stuck.test.mjs": `import test from "node:test";
test("waits forever", () => {
  setInterval(() => {}, 1000);
  return new Promise(() => {});
});
`,
  });
  try {
    const result = await packCheck(dir, ["--test-timeout", "1500"]);
    assert.equal(result.signal, null, result.output);
    assert.equal(result.code, 1, result.output);
    // The file and the hung test are both named, and the hint points at the test.
    assert.match(
      result.output,
      /still running when the limit ended the file: .*stuck\.test\.mjs: test "waits forever"/,
    );
    assert.match(
      result.output,
      /A check did not finish within 1500 ms; the test named above as still running is the one that hung/,
    );
    assert.match(result.output, /its own checks failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a hung test inside a describe is named too", async () => {
  const dir = packWithChecks({
    "grouped.test.mjs": `import { describe, it } from "node:test";
describe("a group", () => {
  it("quick one", () => {});
  it("hangs inside", () => {
    setInterval(() => {}, 1000);
    return new Promise(() => {});
  });
});
`,
  });
  try {
    const result = await packCheck(dir, ["--test-timeout", "1500"]);
    assert.equal(result.signal, null, result.output);
    assert.equal(result.code, 1, result.output);
    assert.match(
      result.output,
      /still running when the limit ended the file: .*grouped\.test\.mjs: test "hangs inside"/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a check that leaves a timer running does not keep the command alive; the tests decide the exit", async () => {
  const dir = packWithChecks({
    "leaky.test.mjs": `import test from "node:test";
test("passes and leaks an interval", () => {
  setInterval(() => {}, 1000);
});
`,
  });
  try {
    const result = await packCheck(dir);
    assert.equal(result.signal, null, result.output);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /valid; 1 own check file passed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a leaky check that also fails still exits 1", async () => {
  const dir = packWithChecks({
    "leaky-fail.test.mjs": `import test from "node:test";
test("fails and leaks", () => {
  setInterval(() => {}, 1000);
  throw new Error("expected failure");
});
`,
  });
  try {
    const result = await packCheck(dir);
    assert.equal(result.signal, null, result.output);
    assert.equal(result.code, 1, result.output);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("test output streams while the checks run", async () => {
  const dir = packWithChecks({
    "slow.test.mjs": `import test from "node:test";
test("announces itself", () => {
  console.log("STREAM-MARKER");
});
test("then takes a while", async () => {
  await new Promise((r) => setTimeout(r, 2500));
});
`,
  });
  try {
    const result = await packCheck(dir);
    assert.equal(result.code, 0, result.output);
    const first = result.chunks.find((c) => /announces itself/.test(c.text));
    assert.ok(first, result.output);
    assert.ok(
      result.elapsed - first.at >= 1500,
      `first output at ${first.at} ms of ${result.elapsed} ms: not streamed`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the built-content-engine hint is still printed when the output names it", async () => {
  const dir = packWithChecks({
    "engine.test.mjs": `import test from "node:test";
test("needs the engine", () => {
  throw new Error("ERR_MODULE_NOT_FOUND: .managed/content-engine.mjs");
});
`,
  });
  try {
    const result = await packCheck(dir);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /run atlas build first/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--test-timeout needs a positive number of milliseconds", async () => {
  const dir = packWithChecks({});
  try {
    for (const value of ["0", "abc", "-5"]) {
      const result = await packCheck(dir, ["--test-timeout", value]);
      assert.equal(result.code, 2, `${value}: ${result.output}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("--test-timeout with a valid number runs the checks and passes", async () => {
  const dir = packWithChecks({
    "fine.test.mjs": `import test from "node:test";
test("passes", () => {});
`,
  });
  try {
    const result = await packCheck(dir, ["--test-timeout", "1000"]);
    assert.equal(result.signal, null, result.output);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /valid; 1 own check file passed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
