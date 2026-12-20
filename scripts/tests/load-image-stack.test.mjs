/**
 * DG-62: the pure parts of the load test's image stack (scripts/load-image-stack.mjs): the run's
 * unique names, the environment compose reads, the cleanup's ownership filter (never another
 * stack's or the dev database's containers), the listing parser, the image record and the start
 * report. No Docker is started.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  imageRecord,
  imageRunNames,
  IMAGE_STACK_SERVICES,
  ownedResources,
  parseListing,
  START_BUDGETS,
  stackEnv,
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
