import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { PassThrough } from "node:stream";
import test from "node:test";
import {
  DEV_DEFAULTS,
  DevUsageError,
  convertServiceLine,
  devCompositionServices,
  devConvertContainer,
  devServicePlan,
  devServiceSettings,
  devServiceToken,
  parseDevArgs,
  renderServiceLine,
  startDevConvertService,
  startDevRenderService,
} from "../dev-managed.mjs";

// The render service and the file import converter that `pnpm dev` (scripts/dev-managed.mjs)
// passes to the managed composition: from the environment, or started by the harness itself.

const TOKEN = /^[\x21-\x7e]{32,512}$/;

test("the environment's render and convert services reach the composition's services", () => {
  assert.deepEqual(devServiceSettings({}), {});
  assert.deepEqual(
    devServiceSettings({
      ATLAS_RENDER_SERVICE_URL: "http://127.0.0.1:8090",
      ATLAS_RENDER_SERVICE_TOKEN: "r".repeat(40),
    }),
    {
      renderService: {
        url: "http://127.0.0.1:8090",
        token: "r".repeat(40),
      },
    },
  );
  assert.deepEqual(
    devServiceSettings({
      ATLAS_CONVERT_SERVICE_URL: "http://127.0.0.1:8091",
      ATLAS_CONVERT_SERVICE_TOKEN: "c".repeat(40),
      ATLAS_RENDER_SERVICE_URL: "http://127.0.0.1:8090",
    }),
    {
      convertService: {
        url: "http://127.0.0.1:8091",
        token: "c".repeat(40),
      },
      // One half set is still passed, so the composition reports it as invalid.
      renderService: { url: "http://127.0.0.1:8090", token: "" },
    },
  );
});

test("the composition gets the started services, or the environment's when it names them", () => {
  const rendering = {
    status: "on",
    renderService: { url: "http://127.0.0.1:49301", token: "r".repeat(43) },
  };
  const converting = {
    status: "on",
    convertService: { url: "http://127.0.0.1:49401", token: "c".repeat(43) },
  };
  assert.deepEqual(devCompositionServices({ env: {} }), {});
  assert.deepEqual(devCompositionServices({ env: {}, rendering, converting }), {
    renderService: rendering.renderService,
    convertService: converting.convertService,
  });
  assert.deepEqual(
    devCompositionServices({
      env: {},
      rendering: { status: "off", reason: "chromium" },
      converting: { status: "off", reason: "image" },
    }),
    {},
  );
  assert.deepEqual(
    devCompositionServices({
      env: {
        ATLAS_RENDER_SERVICE_URL: "http://127.0.0.1:8090",
        ATLAS_RENDER_SERVICE_TOKEN: "e".repeat(40),
      },
    }),
    {
      renderService: { url: "http://127.0.0.1:8090", token: "e".repeat(40) },
    },
  );
});

test("ATLAS_TABLE_ERASURE=on reaches the composition as tableErasure; anything else leaves erasure off", () => {
  assert.deepEqual(
    devCompositionServices({ env: { ATLAS_TABLE_ERASURE: "on" } }),
    { tableErasure: true },
  );
  for (const value of [undefined, "off", "ON", "1", "true"])
    assert.deepEqual(
      devCompositionServices({
        env: value === undefined ? {} : { ATLAS_TABLE_ERASURE: value },
      }),
      {},
      String(value),
    );
});

test("ATLAS_TABLE_LIVE=on reaches the composition with its stream limits; anything else leaves it off", () => {
  assert.deepEqual(
    devCompositionServices({ env: { ATLAS_TABLE_LIVE: "on" } }),
    {
      tableLive: {},
    },
  );
  assert.deepEqual(
    devCompositionServices({
      env: {
        ATLAS_TABLE_LIVE: "on",
        ATLAS_TABLE_LIVE_STREAMS: "4",
        ATLAS_TABLE_LIVE_STREAMS_PER_PERSON: "2",
      },
    }),
    { tableLive: { perProcess: 4, perPerson: 2 } },
  );
  for (const value of [undefined, "off", "ON", "1"])
    assert.deepEqual(
      devCompositionServices({
        env: value === undefined ? {} : { ATLAS_TABLE_LIVE: value },
      }),
      {},
      String(value),
    );
});

test("flags: --no-render, --no-convert, --render, --convert and their refusals", () => {
  assert.equal(parseDevArgs(["--no-render"]).render, "off");
  assert.equal(parseDevArgs(["--no-convert"]).convert, "off");
  assert.equal(parseDevArgs(["--ephemeral", "--render"]).render, "on");
  assert.equal(parseDevArgs(["--ephemeral", "--convert"]).convert, "on");
  assert.equal(
    parseDevArgs(["--external-database", "--no-render"]).render,
    "off",
  );
  for (const argv of [
    ["--render", "--no-render"],
    ["--no-convert", "--convert"],
    ["--render=1"],
    ["--no-render", "--no-render"],
    ["--external-database", "--convert"],
  ])
    assert.throws(() => parseDevArgs(argv), DevUsageError, argv.join(" "));
});

test("plan: both start by default, a throwaway run starts neither, the environment wins", () => {
  const plan = (argv, env = {}) => devServicePlan(parseDevArgs(argv), env);
  assert.deepEqual(plan([]), { render: "start", convert: "start" });
  assert.deepEqual(plan(["--no-render", "--no-convert"]), {
    render: "flag",
    convert: "flag",
  });
  // The check and the hosted walk run --ephemeral and keep today's services.
  assert.deepEqual(plan(["--ephemeral"]), {
    render: "ephemeral",
    convert: "ephemeral",
  });
  assert.deepEqual(plan(["--ephemeral", "--render", "--convert"]), {
    render: "start",
    convert: "start",
  });
  assert.deepEqual(plan(["--external-database"]), {
    render: "start",
    convert: "external-database",
  });
  assert.deepEqual(
    plan(["--render"], {
      ATLAS_RENDER_SERVICE_URL: "http://127.0.0.1:1",
      ATLAS_CONVERT_SERVICE_TOKEN: "x",
    }),
    { render: "environment", convert: "environment" },
  );
  assert.match(devServiceToken(), TOKEN);
  assert.notEqual(devServiceToken(), devServiceToken());
});

/** A child process that prints `lines` (JSON log entries) and exits when killed. */
function fakeSpawn(lines) {
  const calls = [];
  const spawn = (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.exitCode = null;
    child.signals = [];
    child.kill = (signal) => {
      child.signals.push(signal);
      child.exitCode = 0;
      queueMicrotask(() => child.emit("exit", 0, signal));
      return true;
    };
    calls.push({ command, args, options, child });
    setImmediate(() => {
      for (const line of lines) child.stdout.write(`${JSON.stringify(line)}\n`);
    });
    return child;
  };
  return { spawn, calls };
}

test("render service: a child on a free loopback port, allowed only the app's origin, token in its environment", async () => {
  process.env.ATLAS_DEV_RENDER_SENTINEL = "never passed on";
  try {
    const fake = fakeSpawn([
      { event: "listening", service: "atlas-render", port: 49301 },
      { event: "browser-ready", rendererVersion: "atlas-render/1 chromium/1" },
    ]);
    const logs = [];
    const started = await startDevRenderService({
      origin: "http://localhost:6199",
      start: fake.spawn,
      port: async () => 49301,
      log: (entry) => logs.push(entry),
    });
    assert.equal(started.status, "on");
    assert.equal(started.port, 49301);
    assert.equal(started.renderService.url, "http://127.0.0.1:49301");
    assert.match(started.renderService.token, TOKEN);
    const [{ command, args, options, child }] = fake.calls;
    assert.equal(command, process.execPath);
    assert.match(args[0], /services[/\\]render[/\\]start\.mjs$/);
    assert.equal(args.length, 1);
    assert.equal(
      options.env.ATLAS_RENDER_SERVICE_TOKEN,
      started.renderService.token,
    );
    assert.equal(
      options.env.ATLAS_RENDER_ALLOWED_ORIGINS,
      "http://localhost:6199",
    );
    assert.equal(options.env.ATLAS_HOST, "127.0.0.1");
    assert.equal(options.env.PORT, "49301");
    assert.equal(options.env.ATLAS_DEV_RENDER_SENTINEL, undefined);
    for (const name of Object.keys(options.env))
      assert.ok(
        [
          "ATLAS_RENDER_SERVICE_TOKEN",
          "ATLAS_RENDER_ALLOWED_ORIGINS",
          "ATLAS_HOST",
          "PORT",
          "PATH",
          "HOME",
          "TMPDIR",
          "PLAYWRIGHT_BROWSERS_PATH",
        ].includes(name),
        name,
      );
    assert.deepEqual(
      logs.map((entry) => entry.event),
      ["browser-ready"],
    );
    await started.close();
    assert.deepEqual(child.signals, ["SIGTERM"]);
    assert.match(renderServiceLine("start", started), /^on: story PDF/);
  } finally {
    delete process.env.ATLAS_DEV_RENDER_SENTINEL;
  }
});

test("render service: a browser that does not launch, an early exit or a missing script leave render off", async () => {
  const failing = fakeSpawn([
    { event: "browser-launch-failed", error: "Error" },
  ]);
  const chromium = await startDevRenderService({
    origin: "http://localhost:6199",
    start: failing.spawn,
    port: async () => 49302,
  });
  assert.deepEqual(chromium, { status: "off", reason: "chromium" });
  assert.deepEqual(failing.calls[0].child.signals, ["SIGTERM"]);
  assert.match(
    renderServiceLine("start", chromium),
    /playwright install chromium/,
  );

  const exiting = fakeSpawn([]);
  const spawnThenExit = (...args) => {
    const child = exiting.spawn(...args);
    setImmediate(() => {
      child.exitCode = 2;
      child.emit("exit", 2, null);
    });
    return child;
  };
  assert.deepEqual(
    await startDevRenderService({
      origin: "http://localhost:6199",
      start: spawnThenExit,
      port: async () => 49303,
    }),
    { status: "off", reason: "failed" },
  );

  const silent = fakeSpawn([]);
  assert.deepEqual(
    await startDevRenderService({
      origin: "http://localhost:6199",
      start: silent.spawn,
      port: async () => 49304,
      timeoutMs: 50,
    }),
    { status: "off", reason: "failed" },
  );
  assert.deepEqual(silent.calls[0].child.signals, ["SIGTERM"]);

  assert.deepEqual(
    await startDevRenderService({
      origin: "http://localhost:6199",
      script: "/nonexistent/services/render/start.mjs",
    }),
    { status: "off", reason: "missing" },
  );
  assert.equal(renderServiceLine("flag"), "off (--no-render)");
  assert.match(renderServiceLine("ephemeral"), /--render starts it/);
});

// The real entry point with the real Chromium: the environment the harness gives it is one
// `services/render/start.mjs` accepts. Skipped only where Playwright's Chromium is not installed.
const chromiumPath = (() => {
  try {
    return createRequire(import.meta.url)(
      "@playwright/test",
    ).chromium.executablePath();
  } catch {
    return null;
  }
})();
test(
  "render service: the real entry point starts with the harness's environment and stops",
  { skip: !chromiumPath || !existsSync(chromiumPath) ? "no Chromium" : false },
  async () => {
    const started = await startDevRenderService({
      origin: "http://localhost:6199",
    });
    assert.equal(started.status, "on");
    try {
      const health = await fetch(`${started.renderService.url}/healthz`);
      assert.equal(health.status, 200);
      const refused = await fetch(`${started.renderService.url}/v1/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(refused.status, 401);
    } finally {
      await started.close();
    }
    await assert.rejects(fetch(`${started.renderService.url}/healthz`));
  },
);

/** Docker for the converter: images, containers and the calls with their options. */
function fakeConvertDocker({ image = true, container = null } = {}) {
  const calls = [];
  const containers = new Map(container ? [[container.name, container]] : []);
  const run = async (args, options = {}) => {
    calls.push({ args, options });
    if (args[0] === "image" && args[1] === "inspect")
      return image ? JSON.stringify([{ Id: "sha256:convert" }]) : null;
    if (args[0] === "container" && args[1] === "inspect") {
      const live = containers.get(args.at(-1));
      return live ? JSON.stringify([live]) : null;
    }
    if (args[0] === "rm") {
      containers.delete(args.at(-1));
      return "";
    }
    if (args[0] === "run") {
      const name = args[args.indexOf("--name") + 1];
      containers.set(name, {
        Config: {
          Labels: {
            [args[args.indexOf("--label") + 1].split("=")[0]]: "convert",
          },
        },
        NetworkSettings: {
          Ports: { "8091/tcp": [{ HostIp: "127.0.0.1", HostPort: "49401" }] },
        },
      });
      return "container-id";
    }
    throw new Error(`unexpected docker ${args.join(" ")}`);
  };
  return { run, calls, containers };
}

test("converter: the local image on a random loopback port, the token only in Docker's environment", async () => {
  const fake = fakeConvertDocker();
  const started = await startDevConvertService({
    image: "elabs-convert-test",
    run: fake.run,
  });
  assert.equal(started.status, "on");
  assert.equal(started.name, devConvertContainer());
  assert.equal(started.convertService.url, "http://127.0.0.1:49401");
  assert.match(started.convertService.token, TOKEN);
  const { args, options } = fake.calls.find((call) => call.args[0] === "run");
  const pair = (flag, value) =>
    args.some((arg, i) => arg === flag && args[i + 1] === value);
  assert.ok(pair("--name", devConvertContainer()));
  assert.equal(devConvertContainer(), `${DEV_DEFAULTS.container}-convert`);
  assert.ok(pair("--label", "atlas.dev=convert"));
  assert.ok(pair("--publish", "127.0.0.1::8091"));
  assert.ok(pair("--env", "ATLAS_CONVERT_SERVICE_TOKEN"));
  assert.equal(args.at(-1), "elabs-convert-test");
  assert.ok(
    !args.some((arg) => arg.includes(started.convertService.token)),
    "the token is never on Docker's command line",
  );
  assert.equal(
    options.env.ATLAS_CONVERT_SERVICE_TOKEN,
    started.convertService.token,
  );
  assert.match(convertServiceLine("start", started), /^on: "A file"/);
  await started.close();
  assert.ok(
    fake.calls.some(
      (call) =>
        call.args[0] === "rm" &&
        call.args.includes("--force") &&
        call.args.at(-1) === devConvertContainer(),
    ),
  );
  assert.equal(fake.containers.size, 0);
});

test("converter: a missing image or a foreign container leaves import off; a stale one of ours is replaced", async () => {
  const bare = fakeConvertDocker({ image: false });
  const missing = await startDevConvertService({
    image: "elabs-convert-test",
    run: bare.run,
  });
  assert.deepEqual(missing, {
    status: "off",
    reason: "image",
    name: devConvertContainer(),
    image: "elabs-convert-test",
  });
  assert.ok(!bare.calls.some((call) => call.args[0] === "run"));
  assert.match(
    convertServiceLine("start", missing),
    /elabs-convert-test is not built \(pnpm image:convert\)/,
  );

  const foreign = fakeConvertDocker({
    container: {
      name: devConvertContainer(),
      Config: { Labels: {} },
    },
  });
  const taken = await startDevConvertService({ run: foreign.run });
  assert.equal(taken.reason, "foreign");
  assert.match(
    convertServiceLine("start", taken),
    new RegExp(`${devConvertContainer()} exists that pnpm dev did not create`),
  );
  assert.ok(
    !foreign.calls.some((call) => ["rm", "run"].includes(call.args[0])),
    "a container pnpm dev did not create is never touched",
  );

  const stale = fakeConvertDocker({
    container: {
      name: devConvertContainer(),
      Config: { Labels: { "atlas.dev": "convert" } },
    },
  });
  const replaced = await startDevConvertService({ run: stale.run });
  assert.equal(replaced.status, "on");
  assert.deepEqual(
    stale.calls.map((call) => call.args.slice(0, 2).join(" ")),
    [
      "image inspect",
      "container inspect",
      "rm --force",
      "run --detach",
      "container inspect",
    ],
  );
  assert.equal(convertServiceLine("flag"), "off (--no-convert)");
  assert.match(convertServiceLine("external-database"), /runs no Docker/);
});
