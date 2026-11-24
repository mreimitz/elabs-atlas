import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as atlas from "../atlas.mjs";

const fixtures = new URL("./fixtures/pack-contract-2/acme/", import.meta.url)
  .pathname;

function capture() {
  const out = { stdout: "", stderr: "", calls: [] };
  return {
    out,
    deps: {
      stdout: (t) => (out.stdout += t),
      stderr: (t) => (out.stderr += t),
      run: (command, args, opts) => {
        out.calls.push({ command, args, opts });
        return 0;
      },
    },
  };
}

function packRoot(manifest) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-command-"));
  mkdirSync(join(dir, "pack"));
  cpSync(fixtures, join(dir, "pack", "acme"), { recursive: true });
  if (manifest !== undefined)
    writeFileSync(join(dir, "pack", "acme", "pack.json"), manifest);
  return dir;
}

test("every wrong usage is refused with exit 2 and the usage text", () => {
  const cases = [
    [],
    ["frobnicate"],
    ["pack"],
    ["pack", "nope"],
    ["pack", "check", "--bogus"],
    ["pack", "check", "--pack"],
    ["pack", "check", "--pack", "--out"],
    ["build", "--out"],
    ["build", "--ops-out"],
    ["build", "--nope"],
    ["dev", "--port"],
    ["dev", "--port", "abc"],
    ["dev", "--port", "70000"],
    ["dev", "--unknown"],
    ["version", "--extra"],
    ["constructor"],
    ["__proto__"],
  ];
  for (const argv of cases) {
    const { out, deps } = capture();
    assert.equal(atlas.main(argv, deps), 2, JSON.stringify(argv));
    assert.match(out.stderr, /Usage: atlas/);
    assert.deepEqual(out.calls, []);
  }
});

test("help prints the usage and exits 0", () => {
  for (const argv of [["--help"], ["help"]]) {
    const { out, deps } = capture();
    assert.equal(atlas.main(argv, deps), 0);
    assert.match(out.stdout, /pack check/);
    assert.match(out.stdout, /version/);
  }
});

test("arguments parse into options", () => {
  assert.deepEqual(atlas.parseAtlasArgs(["pack", "check", "--pack", "acme"]), {
    command: "pack check",
    options: { pack: "acme" },
  });
  assert.deepEqual(
    atlas.parseAtlasArgs(["build", "--ops", "--out", "/r", "--ops-out", "/o"]),
    {
      command: "build",
      options: { ops: true, out: "/r", "ops-out": "/o" },
    },
  );
  assert.deepEqual(
    atlas.parseAtlasArgs(["dev", "--port", "7000", "--no-seed"]),
    {
      command: "dev",
      options: { port: "7000", "no-seed": true },
    },
  );
});

test("version: baked env wins over git", () => {
  const sha = "a".repeat(40);
  const facts = atlas.versionFacts({
    env: { ATLAS_VERSION: "1.2.3", ATLAS_BUILD: "1.2.3", ATLAS_COMMIT: sha },
    git: () => {
      throw new Error("git must not be read for a baked commit's name");
    },
  });
  assert.equal(facts.version, "1.2.3");
  assert.equal(facts.build, "1.2.3");
  assert.equal(facts.commit, sha);
});

test("version: a baked ATLAS_SOURCE wins over the git remote and is normalized", () => {
  const sha = "c".repeat(40);
  const git = (...args) => {
    if (args[0] === "remote")
      throw new Error("git must not be read for a baked source");
    return sha;
  };
  const facts = atlas.versionFacts({
    env: {
      ATLAS_COMMIT: sha,
      ATLAS_SOURCE: "https://example.com/org/repo.git",
    },
    git,
  });
  assert.equal(facts.source, "https://example.com/org/repo");
  const blank = atlas.versionFacts({
    env: { ATLAS_COMMIT: sha, ATLAS_SOURCE: " " },
    git: (...args) =>
      args[0] === "remote" ? "git@example.com:other/repo.git" : sha,
  });
  assert.equal(blank.source, "https://example.com/other/repo");
});

test("version: git fills what env leaves empty, empty env means unset", () => {
  const sha = "b".repeat(40);
  const git = (...args) =>
    args[0] === "rev-parse" ? sha : "git@example.com:org/repo.git";
  const facts = atlas.versionFacts({
    env: { ATLAS_VERSION: "", ATLAS_BUILD: " ", ATLAS_COMMIT: "" },
    git,
  });
  assert.equal(facts.commit, sha);
  assert.equal(facts.version, `0.0.0-edge.${"b".repeat(12)}`);
  assert.match(facts.build, /^1\.\d+\.\d+$/);
  assert.equal(facts.source, "https://example.com/org/repo");
  assert.deepEqual(Object.keys(facts).sort(), [
    "build",
    "commit",
    "packContract",
    "runtimeBase",
    "schema",
    "source",
    "version",
  ]);
});

test("version: null when neither env nor git gives a value", () => {
  const facts = atlas.versionFacts({
    env: {},
    git: () => {
      throw new Error("no git");
    },
    readers: {
      schema: () => {
        throw new Error("none");
      },
    },
  });
  assert.equal(facts.version, null);
  assert.equal(facts.build, null);
  assert.equal(facts.commit, null);
  assert.equal(facts.source, null);
  assert.equal(facts.schema, null);
  assert.deepEqual(facts.packContract, { oldest: 1, current: 1 });
});

test("atlas version prints one JSON line and exits 0", () => {
  const { out, deps } = capture();
  assert.equal(
    atlas.main(["version"], {
      ...deps,
      env: { ATLAS_VERSION: "9.9.9" },
      git: () => {
        throw new Error("no git");
      },
    }),
    0,
  );
  const facts = JSON.parse(out.stdout);
  assert.equal(facts.version, "9.9.9");
  assert.equal(facts.commit, null);
});

test("pack check passes for the acme reference pack", () => {
  const dir = packRoot();
  try {
    const { out, deps } = capture();
    assert.equal(
      atlas.main(["pack", "check", "--pack", "acme"], {
        ...deps,
        packRoot: dir,
        env: {},
      }),
      0,
    );
    assert.match(out.stdout, /Pack acme: valid/);
    assert.deepEqual(out.calls, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pack check resolves the active pack from ATLAS_PACK", () => {
  const dir = packRoot();
  try {
    const { out, deps } = capture();
    assert.equal(
      atlas.main(["pack", "check"], {
        ...deps,
        packRoot: dir,
        env: { ATLAS_PACK: "acme" },
      }),
      0,
    );
    assert.match(out.stdout, /Pack acme/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pack check exits 1 for a broken pack.json and for an unknown pack", () => {
  const dir = packRoot("{ not json");
  try {
    const { out, deps } = capture();
    assert.equal(
      atlas.main(["pack", "check", "--pack", "acme"], {
        ...deps,
        packRoot: dir,
        env: {},
      }),
      1,
    );
    assert.ok(out.stderr.length > 0);
    assert.equal(out.stdout, "");
    const second = capture();
    assert.equal(
      atlas.main(["pack", "check", "--pack", "missing"], {
        ...second.deps,
        packRoot: dir,
        env: {},
      }),
      1,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pack check runs the pack's own check files and fails when they fail", () => {
  const dir = packRoot();
  try {
    mkdirSync(join(dir, "pack", "acme", "checks"));
    writeFileSync(join(dir, "pack", "acme", "checks", "a.test.mjs"), "");
    const ok = capture();
    assert.equal(
      atlas.main(["pack", "check", "--pack", "acme"], {
        ...ok.deps,
        packRoot: dir,
        env: {},
      }),
      0,
    );
    assert.equal(ok.out.calls.length, 1);
    assert.ok(ok.out.calls[0].args.includes("--test"));
    assert.ok(ok.out.calls[0].args.includes("pack/acme/checks/a.test.mjs"));
    const bad = capture();
    assert.equal(
      atlas.main(["pack", "check", "--pack", "acme"], {
        ...bad.deps,
        run: () => 1,
        packRoot: dir,
        env: {},
      }),
      1,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("build plans the Dockerfile's steps with the pack in the environment", () => {
  const { out, deps } = capture();
  assert.equal(
    atlas.main(["build", "--pack", "acme"], { ...deps, env: {} }),
    0,
  );
  assert.equal(out.calls.length, 2);
  assert.match(out.calls[0].args.at(-1), /scripts\/build-managed\.mjs$/);
  assert.deepEqual(out.calls[1].args.slice(1), ["--stage-runtime", "/runtime"]);
  for (const call of out.calls) assert.equal(call.opts.env.ATLAS_PACK, "acme");
});

test("build --ops adds the ops stage and honours the output folders", () => {
  const { out, deps } = capture();
  assert.equal(
    atlas.main(["build", "--ops", "--out", "/r", "--ops-out", "/o"], {
      ...deps,
      env: {},
    }),
    0,
  );
  assert.equal(out.calls.length, 3);
  assert.deepEqual(out.calls[1].args.slice(1), ["--stage-runtime", "/r"]);
  assert.deepEqual(out.calls[2].args.slice(1), ["--stage-ops", "/o"]);
});

test("build stops at the first failing step and exits 1", () => {
  const { out, deps } = capture();
  assert.equal(
    atlas.main(["build"], {
      ...deps,
      env: {},
      run: (c, a) => {
        out.calls.push({ c, a });
        return 1;
      },
    }),
    1,
  );
  assert.equal(out.calls.length, 1);
});

test("dev without ATLAS_DATABASE_URL exits 2 and starts nothing", () => {
  for (const env of [{}, { ATLAS_DATABASE_URL: "  " }]) {
    const { out, deps } = capture();
    assert.equal(atlas.main(["dev"], { ...deps, env }), 2);
    assert.match(out.stderr, /ATLAS_DATABASE_URL/);
    assert.deepEqual(out.calls, []);
  }
});

test("dev passes the flag through and never puts the URL in argv", () => {
  const url = "postgres://user:secret@db.example:5432/atlas";
  const { out, deps } = capture();
  assert.equal(
    atlas.main(["dev", "--port", "7001", "--no-seed"], {
      ...deps,
      env: { ATLAS_DATABASE_URL: url },
    }),
    0,
  );
  assert.equal(out.calls.length, 1);
  const { args, opts } = out.calls[0];
  assert.deepEqual(args.slice(1), [
    "--external-database",
    "--port",
    "7001",
    "--no-seed",
  ]);
  assert.ok(!args.join(" ").includes("secret"));
  assert.equal(opts.env.ATLAS_DATABASE_URL, url);
});

test("dev --pack selects the pack through ATLAS_PACK, never through argv", () => {
  const { out, deps } = capture();
  const env = { ATLAS_DATABASE_URL: "postgres://localhost/atlas" };
  assert.equal(
    atlas.main(["dev", "--pack", "acme", "--port", "6290"], { ...deps, env }),
    0,
  );
  const { args, opts } = out.calls[0];
  assert.deepEqual(args.slice(1), ["--external-database", "--port", "6290"]);
  assert.equal(opts.env.ATLAS_PACK, "acme");
  assert.equal(opts.env.ATLAS_DATABASE_URL, env.ATLAS_DATABASE_URL);
  assert.equal(env.ATLAS_PACK, undefined, "the caller's env is not changed");
  const plain = capture();
  atlas.main(["dev"], { ...plain.deps, env });
  assert.equal(plain.out.calls[0].opts.env.ATLAS_PACK, undefined);
});

test("dev passes SIGINT and SIGTERM on to its child and resolves the child's status", async () => {
  const { EventEmitter } = await import("node:events");
  const signals = new EventEmitter();
  const child = new EventEmitter();
  const killed = [];
  child.kill = (signal) => killed.push(signal);
  let spawned;
  const done = atlas.runForwardingSignals("node", ["dev.mjs"], {
    env: { A: "1" },
    spawn: (command, args, options) => {
      spawned = { command, args, options };
      return child;
    },
    signals,
  });
  assert.deepEqual(spawned.args, ["dev.mjs"]);
  assert.equal(spawned.options.stdio, "inherit");
  assert.deepEqual(spawned.options.env, { A: "1" });
  signals.emit("SIGTERM", "SIGTERM");
  signals.emit("SIGINT", "SIGINT");
  assert.deepEqual(killed, ["SIGTERM", "SIGINT"]);
  child.emit("exit", 0, null);
  assert.equal(await done, 0);
  assert.equal(signals.listenerCount("SIGTERM"), 0, "listeners removed");
  assert.equal(signals.listenerCount("SIGINT"), 0);
  // ended by a signal, or never started: 1
  const bySignal = new EventEmitter();
  bySignal.kill = () => {};
  const killedRun = atlas.runForwardingSignals("node", [], {
    spawn: () => bySignal,
    signals,
  });
  bySignal.emit("exit", null, "SIGKILL");
  assert.equal(await killedRun, 1);
  const failed = new EventEmitter();
  const failedRun = atlas.runForwardingSignals("nope", [], {
    spawn: () => failed,
    signals,
  });
  failed.emit("error", new Error("ENOENT"));
  assert.equal(await failedRun, 1);
  assert.equal(signals.listenerCount("SIGTERM"), 0);
});

test("dev maps an asynchronous runner's status to 0 or 1", async () => {
  const env = { ATLAS_DATABASE_URL: "postgres://localhost/atlas" };
  const base = capture().deps;
  for (const [status, expected] of [
    [0, 0],
    [3, 1],
  ])
    assert.equal(
      await atlas.main(["dev"], {
        ...base,
        env,
        runDev: () => Promise.resolve(status),
      }),
      expected,
    );
});

test("dev accepts --port 0 (a free port) and passes it through", () => {
  assert.deepEqual(atlas.parseAtlasArgs(["dev", "--port", "0"]), {
    command: "dev",
    options: { port: "0" },
  });
  const { out, deps } = capture();
  assert.equal(
    atlas.main(["dev", "--port", "0"], {
      ...deps,
      env: { ATLAS_DATABASE_URL: "postgres://localhost/atlas" },
    }),
    0,
  );
  assert.deepEqual(out.calls[0].args.slice(1), [
    "--external-database",
    "--port",
    "0",
  ]);
  for (const bad of ["-1", "65536", "0x10", "1.5"]) {
    const refused = capture();
    assert.equal(atlas.main(["dev", "--port", bad], refused.deps), 2, bad);
  }
});

test("failed pack checks that miss the built content engine hint at atlas build", () => {
  const dir = packRoot();
  try {
    mkdirSync(join(dir, "pack", "acme", "checks"));
    writeFileSync(join(dir, "pack", "acme", "checks", "a.test.mjs"), "");
    const missing =
      "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/app/.managed/content-engine.mjs' imported from /app/pack/acme/checks/a.test.mjs";
    const cases = [
      [{ status: 1, output: missing }, true],
      [{ status: 1, output: "AssertionError: expected 1 to equal 2" }, false],
      [
        {
          status: 1,
          output: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'zod'",
        },
        false,
      ],
      [1, false],
    ];
    for (const [result, hinted] of cases) {
      const { out, deps } = capture();
      let options;
      assert.equal(
        atlas.main(["pack", "check", "--pack", "acme"], {
          ...deps,
          run: (command, args, opts) => {
            options = opts;
            return result;
          },
          packRoot: dir,
          env: {},
        }),
        1,
        JSON.stringify(result),
      );
      assert.equal(options.capture, true);
      assert.match(out.stderr, /Pack acme: its own checks failed\./);
      assert.equal(
        /run atlas build first/.test(out.stderr),
        hinted,
        JSON.stringify(result),
      );
    }
    const passed = capture();
    assert.equal(
      atlas.main(["pack", "check", "--pack", "acme"], {
        ...passed.deps,
        run: () => ({ status: 0, output: missing }),
        packRoot: dir,
        env: {},
      }),
      0,
    );
    assert.doesNotMatch(passed.out.stderr, /atlas build/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missingContentEngine needs both the error code and the engine path", () => {
  assert.equal(
    atlas.missingContentEngine(
      "code: 'ERR_MODULE_NOT_FOUND', url: 'file:///app/.managed/content-engine.mjs'",
    ),
    true,
  );
  assert.equal(atlas.missingContentEngine("ERR_MODULE_NOT_FOUND zod"), false);
  assert.equal(
    atlas.missingContentEngine("read .managed/content-engine.mjs"),
    false,
  );
  assert.equal(atlas.missingContentEngine(""), false);
});
