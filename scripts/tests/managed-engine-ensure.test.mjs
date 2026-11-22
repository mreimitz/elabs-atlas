// DG-428 — before tests that reach the hosted services, the gate, the DB runner and the whole
// unit suite build the private content engine bundle when it is missing or no longer matches
// its sources, and leave a current one alone. A failed build ends the run with one line that
// names the build command.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  BUILD_COMMAND,
  bundledFiles,
  engineState,
  ensureEngine,
} from "../ensure-managed-engine.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

/** A scratch repository with two bundled sources, one pack file and a lock file. */
function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-engine-ensure-"));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  write("src/a.ts", "export const a = 1;\n");
  write("src/b.ts", "export const b = 2;\n");
  write("pack/neutral/pack.json", "{}\n");
  write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  return { dir, write };
}

/** A fake build: writes the bundle and reports the modules it bundled, as Rollup does. */
function fakeBuild(dir, { fail, writeNothing } = {}) {
  const calls = [];
  const build = async ({ engine }) => {
    calls.push(engine);
    if (fail) throw new Error(`${fail}\nsecond line`);
    if (!writeNothing) {
      fs.mkdirSync(path.join(dir, ".managed"), { recursive: true });
      fs.writeFileSync(
        path.join(dir, engine),
        `// built ${calls.length}\nexport const version = 1;\n`,
      );
    }
    return {
      output: [
        {
          moduleIds: [
            path.join(dir, "src/a.ts"),
            `${path.join(dir, "src/b.ts")}?raw`,
            "\0virtual:pack",
            path.join(dir, "node_modules/yaml/index.js"),
          ],
        },
      ],
    };
  };
  return { build, calls };
}

const quiet = { log: () => {}, env: {} };

test("a missing bundle is built and its sources recorded; a current one is left alone", async () => {
  const { dir } = scratch();
  try {
    const { build, calls } = fakeBuild(dir);
    assert.equal(engineState({ root: dir, env: {} }).state, "missing");
    const lines = [];
    const found = await ensureEngine({
      root: dir,
      build,
      env: {},
      log: (line) => lines.push(line),
    });
    assert.equal(found.state, "missing");
    assert.equal(calls.length, 1);
    assert.match(
      lines[0],
      /\.managed\/content-engine\.mjs is missing; building it/,
    );
    assert.equal(engineState({ root: dir, env: {} }).state, "current");
    await ensureEngine({ root: dir, build, ...quiet });
    assert.equal(calls.length, 1, "a current bundle is not rebuilt");
    const record = JSON.parse(
      fs.readFileSync(
        path.join(dir, "node_modules/.cache/atlas-engine/sources.json"),
        "utf8",
      ),
    );
    assert.deepEqual(
      Object.keys(record.files).filter((name) => !name.startsWith("scripts/")),
      [
        "pack/neutral/pack.json",
        "pnpm-lock.yaml",
        "server/organization-pack-plugin.mjs",
        "server/organization-pack.mjs",
        "src/a.ts",
        "src/b.ts",
      ].sort(),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a changed source, lock file, pack file or ATLAS_PACK makes the bundle stale and it is rebuilt", async () => {
  const { dir, write } = scratch();
  try {
    const { build, calls } = fakeBuild(dir);
    await ensureEngine({ root: dir, build, ...quiet });
    const stale = (env = {}) => engineState({ root: dir, env });
    write("src/b.ts", "export const b = 3;\n");
    assert.deepEqual(stale(), {
      state: "stale",
      reason: "src/b.ts changed since the build",
    });
    await ensureEngine({ root: dir, build, ...quiet });
    assert.equal(calls.length, 2);
    assert.equal(stale().state, "current");

    write("pnpm-lock.yaml", "lockfileVersion: '9.1'\n");
    assert.equal(stale().reason, "pnpm-lock.yaml changed since the build");
    await ensureEngine({ root: dir, build, ...quiet });

    write("pack/neutral/brand/logo.svg", "<svg/>\n");
    assert.equal(
      stale().reason,
      "pack/neutral/brand/logo.svg changed since the build",
    );
    await ensureEngine({ root: dir, build, ...quiet });

    fs.rmSync(path.join(dir, "src/a.ts"));
    assert.equal(stale().reason, "src/a.ts changed since the build");
    write("src/a.ts", "export const a = 1;\n");
    assert.equal(stale().state, "current", "restoring the content restores it");

    assert.equal(
      stale({ ATLAS_PACK: "other" }).reason,
      "ATLAS_PACK changed since the build",
    );
    assert.equal(calls.length, 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a bundle built some other way has no record of its sources and is rebuilt once", async () => {
  const { dir } = scratch();
  try {
    const { build, calls } = fakeBuild(dir);
    await ensureEngine({ root: dir, build, ...quiet });
    fs.writeFileSync(
      path.join(dir, ".managed/content-engine.mjs"),
      "// other build\n",
    );
    assert.equal(engineState({ root: dir, env: {} }).state, "unrecorded");
    await ensureEngine({ root: dir, build, ...quiet });
    assert.equal(calls.length, 2);
    assert.equal(engineState({ root: dir, env: {} }).state, "current");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed build refuses with one line naming the build command", async () => {
  const { dir } = scratch();
  try {
    const failing = fakeBuild(dir, { fail: "Vite could not resolve x" });
    await assert.rejects(
      ensureEngine({ root: dir, build: failing.build, ...quiet }),
      (error) => {
        assert.equal(error.message.includes("\n"), false, "one line");
        assert.match(
          error.message,
          /is missing and building it failed \(Vite could not resolve x\)/,
        );
        assert.ok(error.message.includes(`\`${BUILD_COMMAND}\``));
        return true;
      },
    );
    const empty = fakeBuild(dir, { writeNothing: true });
    await assert.rejects(
      ensureEngine({ root: dir, build: empty.build, ...quiet }),
      /the build wrote no \.managed\/content-engine\.mjs/,
    );
    assert.equal(
      fs.existsSync(
        path.join(dir, "node_modules/.cache/atlas-engine/sources.json"),
      ),
      false,
      "no record without a bundle",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("only repository modules outside node_modules count as bundled sources", () => {
  const dir = "/repo";
  assert.deepEqual(
    bundledFiles(dir, [
      {
        output: [
          {
            moduleIds: [
              "/repo/src/a.ts",
              "/repo/src/b.ts?inline",
              "\0virtual",
              "/repo/node_modules/x/i.js",
              "/elsewhere/c.ts",
              "relative.ts",
            ],
          },
          { modules: { "/repo/server/managed/e.ts": {} } },
        ],
      },
    ]),
    ["src/a.ts", "src/b.ts", "server/managed/e.ts"],
  );
});

test("the gate checks the content engine bundle right before the unit tests", () => {
  const first = execFileSync("git", ["rev-list", "--max-parents=0", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  })
    .trim()
    .split("\n")[0];
  const plan = spawnSync(
    process.execPath,
    ["scripts/gate.mjs", "--plan", "--base", first],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(plan.status, 0, plan.stderr);
  const steps = plan.stdout.split("\n").filter((line) => /^ {2}\S/.test(line));
  const unit = steps.findIndex((line) => line.startsWith("  unit tests"));
  assert.ok(unit > 0, plan.stdout);
  assert.equal(steps[unit - 1], "  content engine bundle");
  // The verify job: `check` runs the whole unit suite. Only the plan is printed here, so no
  // proof run starts.
  const full = spawnSync(
    process.execPath,
    ["scripts/gate.mjs", "--plan", "--full"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  assert.equal(full.status, 0, full.stderr);
  const fullSteps = full.stdout
    .split("\n")
    .filter((line) => /^ {2}\S/.test(line));
  const check = fullSteps.indexOf("  check");
  assert.ok(check > 0, full.stdout);
  assert.equal(fullSteps[check - 1], "  content engine bundle");
});

test(
  "a missing bundle no longer makes the services unavailable once the run has built it",
  { timeout: 300_000 },
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-engine-real-"));
    try {
      const engine = path.join(dir, "content-engine.mjs");
      const { createContentCompatibility } =
        await import("../../server/managed/content-compatibility.mjs");
      const compatibility = () =>
        createContentCompatibility({
          loadEngine: () => import(`${engine}?t=${Date.now()}`),
        }).compatibilityProfile();
      await assert.rejects(compatibility(), { code: "ERR_MODULE_NOT_FOUND" });
      // The real build, in its own process as the DB runner and the gate run it.
      const built = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const { ensureEngine } = await import(${JSON.stringify(path.join(root, "scripts/ensure-managed-engine.mjs"))}); await ensureEngine({ engine: ${JSON.stringify(engine)}, record: ${JSON.stringify(path.join(dir, "sources.json"))} });`,
        ],
        { cwd: root, encoding: "utf8", timeout: 280_000 },
      );
      assert.equal(built.status, 0, built.stderr);
      assert.match(built.stdout, /content-engine\.mjs is missing; building it/);
      const profile = await compatibility();
      assert.equal(profile.version, 1);
      assert.ok(profile.readVersions.length > 0);
      assert.equal(
        engineState({ engine, record: path.join(dir, "sources.json") }).state,
        "current",
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
