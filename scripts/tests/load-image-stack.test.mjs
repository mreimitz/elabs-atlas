/**
 * DG-62: the pure parts of the load test's image stack (scripts/load-image-stack.mjs): the run's
 * unique names, the environment compose reads, the cleanup's ownership filter (never another
 * stack's or the dev database's containers), the listing parser, the image record and the start
 * report, the load refusal, and the start and cleanup sequence against a recorded stand-in for
 * Docker (startImageStack's `docker` runner), and docker()'s stop path against a stand-in child
 * (its `spawn` option). No Docker is started.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  docker,
  imageRecord,
  imageRunNames,
  IMAGE_STACK_SERVICES,
  loadRefusal,
  MAX_START_LOAD,
  ownedResources,
  parseListing,
  runTags,
  START_BUDGETS,
  stackEnv,
  startImageStack,
  startReport,
} from "../load-image-stack.mjs";

test("each run has its own project and image prefix", () => {
  assert.deepEqual(imageRunNames("0a1b2c3d"), {
    project: "atlasload-0a1b2c3d",
    images: "atlasload-0a1b2c3d",
  });
  const a = imageRunNames();
  const b = imageRunNames();
  assert.match(a.project, /^atlasload-[0-9a-f]{8}$/);
  assert.notEqual(a.project, b.project);
  for (const bad of ["", "0A1B2C3D", "0a1b2c3", "../x", "0a1b2c3d9"])
    assert.throws(() => imageRunNames(bad), /8 lowercase hex/);
});

test("the stack starts the app only, never the operations service", () => {
  assert.deepEqual([...IMAGE_STACK_SERVICES], ["atlas"]);
});

test("compose reads this run's names and port; the owner's port and odd ports are refused", () => {
  const env = stackEnv(
    {
      project: "atlasload-0a1b2c3d",
      images: "atlasload-0a1b2c3d",
      port: 54321,
    },
    { PATH: "/bin" },
  );
  assert.deepEqual(env, {
    PATH: "/bin",
    ATLAS_LOCAL_PROJECT: "atlasload-0a1b2c3d",
    ATLAS_LOCAL_IMAGES: "atlasload-0a1b2c3d",
    ATLAS_LOCAL_PORT: "54321",
  });
  const names = imageRunNames("0a1b2c3d");
  assert.throws(() => stackEnv({ ...names, port: 6181 }, {}), /owner/);
  for (const port of [0, 80, 1023, 65536, 5432.5, "54321"])
    assert.throws(() => stackEnv({ ...names, port }, {}), /1024 to 65535/);
});

test("cleanup selects only what the run created, never the dev database or another stack", () => {
  const project = "atlasload-0a1b2c3d";
  const listed = [
    { id: "c1", name: "atlasload-0a1b2c3d-atlas-1" },
    { id: "c2", name: "atlasload-0a1b2c3d-db-1" },
    { id: "n1", name: "atlasload-0a1b2c3d_default" },
    { id: "v1", name: "atlasload-0a1b2c3d_database" },
    { id: "x1", name: "elabs-dev-postgres" },
    { id: "x2", name: "elabs-dev-postgres-1" },
    { id: "x3", name: "atlasload-ffffffff-atlas-1" },
    { id: "x4", name: "atlasload-0a1b2c3dx-atlas-1" },
    { id: "x5", name: "atlas-local-atlas-1" },
    { id: "", name: "atlasload-0a1b2c3d-empty-id" },
    { id: "x6" },
  ];
  assert.deepEqual(
    ownedResources(project, listed).map((item) => item.id),
    ["c1", "c2", "n1", "v1"],
  );
  // A project name that is not a load run's never selects anything.
  for (const foreign of ["elabs-dev-postgres", "atlas-local", "", "atlasload-"])
    assert.throws(() => ownedResources(foreign, listed), /not a load-run/);
});

test("docker listings parse into ids and names", () => {
  assert.deepEqual(
    parseListing("abc123 /atlasload-0a1b2c3d-atlas-1\n\n  def456 net_x  \n"),
    [
      { id: "abc123", name: "atlasload-0a1b2c3d-atlas-1" },
      { id: "def456", name: "net_x" },
    ],
  );
  assert.deepEqual(parseListing(""), []);
  assert.deepEqual(parseListing("lonely"), [{ id: "lonely", name: "" }]);
});

test("the image record keeps id, creation time, labels and NODE_ENV", () => {
  const inspected = [
    {
      Id: "sha256:aa",
      Created: "2026-12-20T10:00:00Z",
      Config: {
        Labels: { "org.opencontainers.image.revision": "4f116b537" },
        Env: ["PATH=/usr/bin", "NODE_ENV=development"],
      },
    },
  ];
  assert.deepEqual(imageRecord(inspected), {
    id: "sha256:aa",
    created: "2026-12-20T10:00:00Z",
    labels: { "org.opencontainers.image.revision": "4f116b537" },
    nodeEnv: "development",
  });
  assert.deepEqual(imageRecord({ Id: "sha256:bb", Config: {} }), {
    id: "sha256:bb",
    created: null,
    labels: {},
    nodeEnv: null,
  });
  assert.equal(imageRecord([]), null);
  assert.equal(imageRecord(null), null);
});

test("the start report records the timings and fails a slow or missing start", () => {
  const ok = startReport(
    { buildMs: 1000, coldStartMs: 20_000, restartsMs: [9000, 3000, 5000] },
    3,
  );
  assert.deepEqual(ok.failures, []);
  assert.equal(ok.record.restartMedianMs, 5000);
  assert.deepEqual(ok.record.restartsMs, [9000, 3000, 5000]);
  assert.equal(ok.record.budgets.status, START_BUDGETS.status);

  const slow = startReport(
    {
      buildMs: 1,
      coldStartMs: START_BUDGETS.coldStartMs + 1,
      restartsMs: [START_BUDGETS.restartMs + 1],
    },
    1,
  );
  assert.equal(slow.failures.length, 2);
  assert.match(slow.failures[0], /cold start/);
  assert.match(slow.failures[1], /slowest restart/);

  assert.deepEqual(
    startReport({ buildMs: 1, coldStartMs: 1, restartsMs: [100] }, 3).failures,
    ["1 of 3 restarts were timed"],
  );
  assert.deepEqual(
    startReport(
      { buildMs: 1, coldStartMs: 1, restartsMs: [], restartError: "boom" },
      3,
    ).failures,
    ["a restart failed: boom"],
  );
  const none = startReport({ buildMs: 1, coldStartMs: 1 }, 0);
  assert.deepEqual(none.failures, []);
  assert.equal(none.record.restartMedianMs, null);
});

test("a run untags exactly its four own image tags", () => {
  assert.deepEqual(runTags(imageRunNames("0a1b2c3d")), [
    "atlasload-0a1b2c3d:latest",
    "atlasload-0a1b2c3d-runtime:latest",
    "atlasload-0a1b2c3d-ops:latest",
    "atlasload-0a1b2c3d-secrets:latest",
  ]);
  for (const images of ["atlas", "elabs-dev-postgres", "atlasload-", ""])
    assert.throws(() => runTags({ images }), /not a load-run/);
});

test("a measurement starts up to a load of 12 and refuses above it", () => {
  assert.equal(MAX_START_LOAD, 12);
  assert.equal(loadRefusal(0.5), null);
  assert.equal(loadRefusal(12.0), null);
  assert.match(loadRefusal(12.1), /^Not started: .* 12\.1, above 12\./);
  assert.equal(loadRefusal(16, 20), null);
  assert.match(loadRefusal(16), /16\.0/);
});

/**
 * A stand-in for Docker: records every command in `events`, answers the listings with this
 * run's objects mixed with foreign ones, and lets each test decide what the build does.
 */
function fakeDocker(build) {
  const events = [];
  const calls = [];
  const runner = (args, options = {}) => {
    calls.push(args);
    events.push(`docker ${args.join(" ")}`);
    if (args.includes("build")) return build(options, events);
    const listing = {
      ps: [
        "c1 atlasload-0a1b2c3d-atlas-1",
        "c2 /atlasload-0a1b2c3d-database-1",
        "x1 elabs-dev-postgres-1",
        "x2 atlasload-ffffffff-atlas-1",
      ],
      network: [
        "n1 atlasload-0a1b2c3d_default",
        "x3 atlasload-ffffffff_default",
        "x4 bridge",
      ],
      volume: [
        "atlasload-0a1b2c3d_database atlasload-0a1b2c3d_database",
        "atlasload-ffffffff_database atlasload-ffffffff_database",
        "elabs-dev-postgres-data elabs-dev-postgres-data",
      ],
    };
    if (args[0] === "ps") return Promise.resolve(listing.ps.join("\n"));
    if (args[1] === "ls") return Promise.resolve(listing[args[0]].join("\n"));
    if (args[0] === "image" && args[1] === "inspect")
      return Promise.resolve(JSON.stringify([{ Id: "sha256:aa", Config: {} }]));
    return Promise.resolve("");
  };
  return { runner, events, calls };
}

const FOREIGN = [
  "x1",
  "x2",
  "x3",
  "x4",
  "elabs-dev-postgres-1",
  "elabs-dev-postgres-data",
  "atlasload-ffffffff_database",
];

test("a failed start removes only this run's objects and tags, handing out the cleanup first", async () => {
  const names = imageRunNames("0a1b2c3d");
  const { runner, events, calls } = fakeDocker(() =>
    Promise.reject(new Error("build failed")),
  );
  let stop = null;
  await assert.rejects(
    startImageStack({
      log: () => {},
      docker: runner,
      names,
      freePort: async () => 54321,
      onStop: (fn) => {
        events.push("onStop");
        stop = fn;
      },
    }),
    /build failed/,
  );
  // The cleanup was handed out before the first Docker command.
  assert.equal(events[0], "onStop");
  const removals = calls.filter(
    (args) =>
      args[0] === "rm" ||
      (args[1] === "rm" && ["network", "volume", "image"].includes(args[0])),
  );
  for (const args of removals)
    for (const foreign of FOREIGN)
      assert.ok(!args.includes(foreign), `${args.join(" ")} names ${foreign}`);
  assert.deepEqual(
    calls.find((args) => args[0] === "rm"),
    ["rm", "-f", "-v", "c1", "c2"],
  );
  assert.deepEqual(
    calls.find((args) => args[0] === "network" && args[1] === "rm"),
    ["network", "rm", "n1"],
  );
  assert.deepEqual(
    calls.find((args) => args[0] === "volume" && args[1] === "rm"),
    ["volume", "rm", "atlasload-0a1b2c3d_database"],
  );
  assert.deepEqual(
    calls
      .filter((args) => args[0] === "image" && args[1] === "rm")
      .map((args) => args.at(-1)),
    runTags(names),
  );
  // A later call (the caller's own cleanup) answers the same list, not "nothing".
  const removed = await stop();
  assert.ok(removed.includes("container atlasload-0a1b2c3d-atlas-1"));
  assert.ok(removed.includes("image tag atlasload-0a1b2c3d:latest"));
  assert.deepEqual(await stop(), removed);
  assert.equal(calls.filter((args) => args[0] === "rm").length, 1);
});

test("stop during the build waits for the build to exit, then lists, and never starts the stack", async () => {
  const names = imageRunNames("0a1b2c3d");
  let buildStarted;
  const building = new Promise((resolve) => {
    buildStarted = resolve;
  });
  // The build is told to stop and exits a moment later; it reports success, as a build that
  // finished just as the stop came would: the start must still not go on to `up`.
  const { runner, events, calls } = fakeDocker(({ signal }, log) => {
    buildStarted();
    return new Promise((resolve) => {
      signal.addEventListener(
        "abort",
        () =>
          setTimeout(() => {
            log.push("build exited");
            resolve("");
          }, 20),
        { once: true },
      );
    });
  });
  let stop = null;
  const started = startImageStack({
    log: () => {},
    docker: runner,
    names,
    freePort: async () => 54321,
    onStop: (fn) => {
      stop = fn;
    },
  });
  await building;
  const removed = await stop();
  await assert.rejects(started, /stopped before the stack started/);
  const exited = events.indexOf("build exited");
  const firstListing = events.findIndex((e) => e.startsWith("docker ps -a"));
  assert.ok(exited >= 0, "the build was stopped");
  assert.ok(
    exited < firstListing,
    "nothing is listed before the build has exited",
  );
  assert.ok(
    !calls.some((args) => args.includes("up")),
    "no `up` after the stop",
  );
  assert.ok(
    !calls.some((args) => args[0] === "image" && args[1] === "inspect"),
    "no inspect after the stop",
  );
  assert.ok(removed.includes("volume atlasload-0a1b2c3d_database"));
});

/** A stand-in for a spawned `docker` child: records the signals it is sent, exits when told. */
function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.signals = [];
  child.kill = (signal) => {
    child.signals.push(signal);
    return true;
  };
  const spawned = [];
  const spawn = (...args) => {
    spawned.push(args);
    return child;
  };
  return { child, spawn, spawned };
}

/** "pending", "resolved" or "rejected" after `ms`; a pending promise keeps its handlers. */
async function stateAfter(promise, ms = 30) {
  return Promise.race([
    promise.then(
      () => "resolved",
      () => "rejected",
    ),
    delay(ms).then(() => "pending"),
  ]);
}

test("docker(): an abort sends SIGTERM and settles only after the child's exit", async () => {
  const { child, spawn } = fakeChild();
  const halt = new AbortController();
  const run = docker(["build"], {
    spawn,
    signal: halt.signal,
    graceMs: 10_000,
  });
  halt.abort();
  assert.deepEqual(child.signals, ["SIGTERM"]);
  assert.equal(
    await stateAfter(run),
    "pending",
    "the promise waits for the child's exit, not for the abort",
  );
  child.emit("exit", null, "SIGTERM");
  await assert.rejects(run, /stopped: the run is stopping/);
});

test("docker(): a child that does not exit within the grace gets SIGKILL", async () => {
  const { child, spawn } = fakeChild();
  const halt = new AbortController();
  const run = docker(["compose"], { spawn, signal: halt.signal, graceMs: 20 });
  halt.abort();
  assert.equal(await stateAfter(run, 80), "pending");
  assert.deepEqual(child.signals, ["SIGTERM", "SIGKILL"]);
  child.emit("exit", null, "SIGKILL");
  await assert.rejects(run, /stopped/);
});

test("docker(): a run that is already stopping starts no child", async () => {
  const { spawn, spawned } = fakeChild();
  const halt = new AbortController();
  halt.abort();
  await assert.rejects(
    docker(["compose"], { spawn, signal: halt.signal }),
    /not started: the run is stopping/,
  );
  assert.equal(spawned.length, 0);
});

test("docker(): the time limit sends SIGTERM and settles only after the child's exit", async () => {
  const { child, spawn } = fakeChild();
  const run = docker(["build"], { spawn, timeoutMs: 10, graceMs: 10_000 });
  assert.equal(await stateAfter(run, 50), "pending");
  assert.deepEqual(child.signals, ["SIGTERM"]);
  child.emit("exit", null, "SIGTERM");
  await assert.rejects(run, /took more than/);
});
