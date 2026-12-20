/**
 * DG-339 / DG-62: the pure checks of the hosted load test (scripts/load-managed.mjs) over
 * recorded results: percentiles, the per-route summary, the cross-user leak check, the
 * data-loss check and the verdict that decides the exit code, and the helpers that keep a
 * failing step, setup or phase from skipping the read back, the cleanup or the report.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { validateImageUpload } from "../../server/managed/asset-validation.mjs";
import {
  assignPeople,
  BUDGET_STATUS,
  devLifecycle,
  findDataLoss,
  findLeaks,
  guardedStep,
  injectedDelay,
  listedIds,
  loadTarget,
  parseInjectDelay,
  percentile,
  PICTURE_BUDGETS,
  pictureFindings,
  pngOfSize,
  requestLogEntries,
  routeTable,
  runPhases,
  SETUP_PREFIX,
  setUpAll,
  summarizePictures,
  summarizeRoutes,
  summarizeServerLog,
  verdict,
  workloadRecord,
} from "../load-managed-checks.mjs";

test("percentile is the nearest rank", () => {
  const hundred = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.equal(percentile(hundred, 50), 50);
  assert.equal(percentile(hundred, 95), 95);
  assert.equal(percentile(hundred, 100), 100);
  assert.equal(percentile([7], 95), 7);
  // Twenty values: p95 is the 19th smallest, not the largest.
  const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.equal(percentile(twenty, 95), 19);
  assert.equal(percentile([3, 1, 2], 50), 2);
  assert.equal(percentile([], 50), null);
  assert.throws(() => percentile([1], 0), RangeError);
  assert.throws(() => percentile([1], 101), RangeError);
});

test("the route summary counts statuses and unexpected answers", () => {
  const routes = summarizeRoutes([
    { route: "GET b", ms: 10.4, status: 200, expected: true },
    { route: "GET b", ms: 30, status: 200, expected: true },
    { route: "GET b", ms: 20, status: 500, expected: false },
    { route: "GET a", ms: 5, status: 503, expected: true },
    { route: "GET a", ms: 6, status: 0, expected: false },
  ]);
  assert.deepEqual(Object.keys(routes), ["GET a", "GET b"]);
  assert.deepEqual(routes["GET b"], {
    count: 3,
    p50: 20,
    p95: 30,
    max: 30,
    statuses: { 200: 2, 500: 1 },
    unexpected: 1,
    serverErrors: 1,
  });
  assert.equal(routes["GET a"].unexpected, 1);
  assert.equal(routes["GET a"].serverErrors, 0, "an expected 503 is no error");
  assert.match(routeTable(routes), /^route\s+n\s+p50\s+p95\s+max\s+statuses\n/);
  assert.match(routeTable(routes), /GET b\s+3\s+20\s+30\s+30\s+200x2 500x1/);
});

const owners = new Map([
  ["doc-bea", "bea"],
  ["folder-bea", "bea"],
  ["doc-chris", "chris"],
]);

test("another person reading, listing or receiving a private item is a leak", () => {
  const leaks = findLeaks(
    [
      { observer: "chris", itemId: "doc-bea", how: "read", status: 200 },
      { observer: "chris", itemId: "doc-bea", how: "read", status: 304 },
      { observer: "dana", itemId: "folder-bea", how: "list" },
      { observer: "bea", itemId: "doc-chris", how: "event" },
    ],
    owners,
  );
  assert.deepEqual(
    leaks.map((l) => `${l.observer}:${l.itemId}:${l.how}:${l.owner}`),
    [
      "chris:doc-bea:read:bea",
      "chris:doc-bea:read:bea",
      "dana:folder-bea:list:bea",
      "bea:doc-chris:event:chris",
    ],
  );
});

test("refused reads, own items and items the run did not create are no leak", () => {
  assert.deepEqual(
    findLeaks(
      [
        { observer: "chris", itemId: "doc-bea", how: "read", status: 404 },
        { observer: "chris", itemId: "doc-bea", how: "read", status: 403 },
        { observer: "bea", itemId: "doc-bea", how: "list" },
        { observer: "bea", itemId: "doc-bea", how: "read", status: 200 },
        { observer: "chris", itemId: "someone-elses", how: "list" },
      ],
      owners,
    ),
    [],
  );
});

test("a view-count batch that answers another person's document id is a leak", () => {
  const owners = new Map([
    ["mine", "bea"],
    ["theirs", "chris"],
  ]);
  const seen = (json) =>
    listedIds(json).map((itemId) => ({
      observer: "bea",
      itemId,
      how: "list",
      route: "GET stats/views (other person)",
    }));
  const views = (ids) => ({
    items: ids.map((documentId) => ({ documentId, views: 3 })),
  });
  // The batch leaves the other person's document out: no leak.
  assert.deepEqual(findLeaks(seen(views(["mine"])), owners), []);
  // The batch answers it: a leak, found by its `documentId`.
  assert.deepEqual(
    findLeaks(seen(views(["mine", "theirs"])), owners).map((l) => l.itemId),
    ["theirs"],
  );
  // Lists name items by `id`, a folder's children too.
  assert.deepEqual(
    listedIds({ items: [{ id: "a" }], children: { items: [{ id: "b" }] } }),
    ["a", "b"],
  );
  assert.deepEqual(listedIds(null), []);
});

const created = { revisionId: "r0", yamlHash: "h0" };
const saves = [
  { revisionId: "r1", yamlHash: "h1" },
  { revisionId: "r2", yamlHash: "h2" },
];
const documents = (doc) =>
  new Map([["d", { created, saves, staleAccepted: 0, ...doc }]]);
const final = (extra) =>
  new Map([
    [
      "d",
      {
        headRevisionId: "r2",
        headYamlHash: "h2",
        revisionIds: ["r2", "r1", "r0"],
        ...extra,
      },
    ],
  ]);

test("every save kept and the last one the head is no data loss", () => {
  assert.deepEqual(findDataLoss(documents(), final()), []);
  // Nothing saved: the head is still the created revision.
  assert.deepEqual(
    findDataLoss(
      documents({ saves: [] }),
      final({ headRevisionId: "r0", headYamlHash: "h0", revisionIds: ["r0"] }),
    ),
    [],
  );
});

test("a lost, overwritten or unreadable save is data loss", () => {
  assert.deepEqual(findDataLoss(documents(), final({ headRevisionId: "r1" })), [
    "d: head is r1, the last successful save was r2",
  ]);
  assert.deepEqual(
    findDataLoss(documents(), final({ headYamlHash: "other" })),
    ["d: the head's text is not the text last saved"],
  );
  assert.deepEqual(
    findDataLoss(documents(), final({ revisionIds: ["r2", "r0"] })),
    ["d: saved revision r1 is not in its history"],
  );
  assert.deepEqual(findDataLoss(documents({ staleAccepted: 1 }), final()), [
    "d: 1 save(s) on a stale version were accepted",
  ]);
  // Two tabs saved the same version at once and both were accepted.
  assert.deepEqual(findDataLoss(documents({ bothAccepted: 1 }), final()), [
    "d: 1 race(s) where two saves of the same version were both accepted",
  ]);
  assert.deepEqual(findDataLoss(documents(), new Map()), [
    "d: could not be read back (not read)",
  ]);
  assert.deepEqual(
    findDataLoss(documents(), new Map([["d", { error: "document 404" }]])),
    ["d: could not be read back (document 404)"],
  );
});

test("the verdict fails on leaks, loss, unexpected answers, slow routes and an idle mix", () => {
  const route = (extra) => ({
    count: 10,
    p50: 10,
    p95: 50,
    max: 60,
    statuses: { 200: 10 },
    unexpected: 0,
    serverErrors: 0,
    ...extra,
  });
  const clean = {
    routes: { "GET a": route(), "GET events (open)": route({ p95: 5000 }) },
    leaks: [],
    losses: [],
    p95Ms: 1000,
    exempt: ["GET events (open)"],
    saves: 5,
    conflicts: 1,
  };
  assert.deepEqual(verdict(clean), []);
  // The stream's expected 503 while it is off fails nothing.
  assert.deepEqual(
    verdict({
      ...clean,
      routes: { "GET events (open)": route({ statuses: { 503: 3 } }) },
    }),
    [],
  );
  assert.deepEqual(verdict({ ...clean, leaks: [{}] }), [
    "1 cross-user leak(s) of private items",
  ]);
  assert.deepEqual(verdict({ ...clean, losses: ["x"] }), [
    "1 data-loss finding(s)",
  ]);
  assert.deepEqual(
    verdict({
      ...clean,
      routes: {
        "GET a": route({
          statuses: { 200: 9, 500: 1 },
          unexpected: 1,
          serverErrors: 1,
        }),
      },
    }),
    ["GET a: 1 server error(s) (5xx)", "GET a: 1 unexpected answer(s)"],
  );
  assert.deepEqual(
    verdict({ ...clean, routes: { "GET a": route({ p95: 1001 }) } }),
    ["GET a: p95 1001 ms is over 1000 ms"],
  );
  assert.deepEqual(verdict({ ...clean, saves: 0, conflicts: 0 }), [
    "no save succeeded",
    "no stale save was refused as a conflict",
  ]);
  // Races: possible but none ran, or one that no save won.
  assert.deepEqual(verdict({ ...clean, races: 3 }), []);
  assert.deepEqual(verdict({ ...clean, races: 0 }), [
    "no same-document race ran",
  ]);
  assert.deepEqual(verdict({ ...clean, races: 3, racesWithoutWinner: 1 }), [
    "1 same-document race(s) where neither save was accepted",
  ]);
});

test("setup routes have no latency budget but still fail on errors", () => {
  const route = (extra) => ({
    count: 10,
    p50: 10,
    p95: 50,
    max: 60,
    statuses: { 201: 10 },
    unexpected: 0,
    serverErrors: 0,
    ...extra,
  });
  const base = { leaks: [], losses: [], p95Ms: 1000, saves: 1, conflicts: 1 };
  const setup = `${SETUP_PREFIX}POST documents`;
  assert.deepEqual(
    verdict({ ...base, routes: { [setup]: route({ p95: 4000 }) } }),
    [],
  );
  assert.deepEqual(
    verdict({
      ...base,
      routes: { [setup]: route({ unexpected: 1, serverErrors: 1 }) },
    }),
    [`${setup}: 1 server error(s) (5xx)`, `${setup}: 1 unexpected answer(s)`],
  );
  // The same route outside setup keeps its budget.
  assert.deepEqual(
    verdict({ ...base, routes: { "POST documents": route({ p95: 4000 }) } }),
    ["POST documents: p95 4000 ms is over 1000 ms"],
  );
});

test("sessions are shared round-robin, at most 8 per person", () => {
  assert.deepEqual(assignPeople(4, ["bea", "chris"]), [
    "bea",
    "chris",
    "bea",
    "chris",
  ]);
  assert.equal(assignPeople(24, ["bea", "chris", "dana"]).length, 24);
  assert.throws(
    () => assignPeople(25, ["bea", "chris", "dana"]),
    /9 per person; the change stream allows 8/,
  );
  assert.throws(() => assignPeople(1, []), /no users/);
});

test("a step that throws is recorded as unexpected and the session goes on", async () => {
  const records = [];
  assert.equal(await guardedStep("step save", async () => 7, records), 7);
  assert.equal(
    await guardedStep(
      "step save",
      async () => {
        throw new SyntaxError("Unexpected token < in JSON");
      },
      records,
    ),
    undefined,
  );
  assert.equal(records.length, 1);
  assert.deepEqual(
    { ...records[0], error: undefined },
    {
      route: "step save (exception)",
      ms: 0,
      status: 0,
      expected: false,
      error: undefined,
    },
  );
  assert.match(records[0].error, /Unexpected token/);
  assert.equal(summarizeRoutes(records)["step save (exception)"].unexpected, 1);
});

test("a failed setup waits for the other setups before reporting", async () => {
  const order = [];
  const slow = {
    setUp: async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      order.push("slow done");
    },
  };
  const failing = {
    setUp: async () => {
      throw new Error("folder 500");
    },
  };
  const failures = await setUpAll([slow, failing]);
  order.push("reported");
  assert.deepEqual(order, ["slow done", "reported"]);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].index, 1);
  assert.equal(failures[0].error.message, "folder 500");
  assert.deepEqual(await setUpAll([{ setUp: async () => {} }]), []);
});

test("the cleanup runs when the mix or the read back throws", async () => {
  const phases = [];
  const cleanUp = async () => {
    phases.push("cleanUp");
    return ["left"];
  };
  const broken = await runPhases({
    work: async () => {
      phases.push("work");
      throw new Error("boom");
    },
    readBack: async () => phases.push("readBack"),
    cleanUp,
  });
  assert.deepEqual(phases, ["work", "cleanUp"]);
  assert.equal(broken.fatal.message, "boom");
  assert.deepEqual(broken.left, ["left"]);

  phases.length = 0;
  const failedReadBack = await runPhases({
    work: async () => phases.push("work"),
    readBack: async () => {
      throw new Error("read");
    },
    cleanUp,
  });
  assert.deepEqual(phases, ["work", "cleanUp"]);
  assert.equal(failedReadBack.fatal.message, "read");

  phases.length = 0;
  const fine = await runPhases({
    work: async () => phases.push("work"),
    readBack: async () => phases.push("readBack"),
    cleanUp,
  });
  assert.deepEqual(phases, ["work", "readBack", "cleanUp"]);
  assert.equal(fine.fatal, null);
});

test("--ephemeral reads the throwaway server's origin from its ready line and ignores the rest", () => {
  const ready = JSON.stringify({
    event: "dev-managed-ready",
    origin: "http://localhost:51234",
    apiOrigin: "http://127.0.0.1:51235",
  });
  assert.deepEqual(devLifecycle(ready), {
    origin: "http://localhost:51234",
    databasePort: null,
    stateDir: null,
  });
  assert.deepEqual(
    devLifecycle(
      JSON.stringify({
        event: "dev-managed-failed",
        message: "Docker is not running",
      }),
    ),
    { failed: "Docker is not running" },
  );
  for (const line of [
    JSON.stringify({ event: "dev-managed-log", message: "Starting database" }),
    JSON.stringify({ event: "request-complete", status: 200 }),
    JSON.stringify({ event: "dev-managed-ready" }),
    "  VITE ready in 900 ms",
    "",
  ])
    assert.equal(devLifecycle(line), null, line);
});

test("the load test names its server: --ephemeral or --origin, never a default and never both", () => {
  assert.deepEqual(loadTarget({ ephemeral: true }), {
    ephemeral: true,
    origin: null,
  });
  assert.throws(
    () => loadTarget({ ephemeral: true, origin: "http://localhost:6181" }),
    /leave out --origin/,
  );
  // The bare form would have run against the dev port, where the owner's own server runs.
  assert.throws(() => loadTarget({ ephemeral: false }), /name the server/);
  assert.throws(() => loadTarget({}), /name the server/);
  assert.deepEqual(
    loadTarget({ ephemeral: false, origin: "http://127.0.0.1:7000" }),
    { ephemeral: false, origin: "http://127.0.0.1:7000" },
  );
  // DG-62: --image starts its own stack, so it takes no origin and excludes --ephemeral.
  assert.deepEqual(loadTarget({ image: true }), {
    ephemeral: false,
    image: true,
    origin: null,
  });
  assert.throws(
    () => loadTarget({ image: true, ephemeral: true }),
    /choose one/,
  );
  assert.throws(
    () => loadTarget({ image: true, origin: "http://localhost:7000" }),
    /--image starts its own server/,
  );
  assert.throws(() => loadTarget({ image: false }), /--image/);
  // The owner's own server is never a load target, however its origin is written.
  for (const origin of [
    "http://localhost:6181",
    "http://127.0.0.1:6181/",
    "http://localhost:6181/app",
  ])
    assert.throws(
      () => loadTarget({ ephemeral: false, origin }),
      /6181 is the owner's own server/,
    );
  assert.deepEqual(
    loadTarget({ ephemeral: false, origin: "http://localhost:61810" }),
    { ephemeral: false, origin: "http://localhost:61810" },
  );
});

test("--inject-delay reads METHOD:/api/path-prefix:ms and refuses anything else", () => {
  assert.equal(parseInjectDelay(undefined), null);
  assert.deepEqual(parseInjectDelay("GET:/api/v1/personal:1500"), {
    method: "GET",
    prefix: "/api/v1/personal",
    ms: 1500,
  });
  for (const bad of [
    "",
    "GET:/api/v1/personal",
    "get:/api/v1/personal:10",
    "GET:/v1/personal:10",
    "GET:/api/v1/personal:0",
    "GET:/api/v1/personal:60001",
    "GET:/api/v1/personal:1.5",
    "GET:/api/v1/personal:soon",
  ])
    assert.throws(() => parseInjectDelay(bad), /--inject-delay is METHOD/, bad);
});

test("the injected wait applies only to the matching method and path prefix", () => {
  const inject = parseInjectDelay("GET:/api/v1/personal:1200");
  assert.equal(injectedDelay(inject, "GET", "/api/v1/personal?limit=5"), 1200);
  assert.equal(injectedDelay(inject, "POST", "/api/v1/personal"), 0);
  assert.equal(injectedDelay(inject, "GET", "/api/v1/documents"), 0);
  assert.equal(injectedDelay(null, "GET", "/api/v1/personal"), 0);
});

test("a slowdown injected on one route fails the budget on that route only", () => {
  // The records a run would make: personal reads take 40 ms plus the injected wait.
  const inject = parseInjectDelay("GET:/api/v1/personal:1200");
  const records = [];
  for (let i = 0; i < 20; i += 1) {
    for (const [route, method, path] of [
      ["GET personal", "GET", "/api/v1/personal"],
      ["GET documents/{id}", "GET", "/api/v1/documents/x"],
    ])
      records.push({
        route,
        status: 200,
        expected: true,
        ms: 40 + injectedDelay(inject, method, path),
      });
  }
  const clean = { leaks: [], losses: [], p95Ms: 1000, saves: 1, conflicts: 1 };
  assert.deepEqual(verdict({ ...clean, routes: summarizeRoutes(records) }), [
    "GET personal: p95 1240 ms is over 1000 ms",
  ]);
  const plain = records.map((r) => ({ ...r, ms: 40 }));
  assert.deepEqual(verdict({ ...clean, routes: summarizeRoutes(plain) }), []);
});

test("the workload record counts sessions and people, never accounts, and the sizes worked on", () => {
  const documents = new Map([
    ["a", { created: { bytes: 50 }, saves: [{ bytes: 60 }, { bytes: 70 }] }],
    ["b", { created: { bytes: 40 }, saves: [] }],
  ]);
  const w = workloadRecord({
    documents,
    sessions: 4,
    people: ["bea", "chris", "bea", "chris"],
  });
  assert.equal(w.concurrentSessions, 4);
  assert.equal(w.distinctPeople, 2);
  assert.match(w.note, /not accounts/);
  assert.equal(w.documents, 2);
  assert.deepEqual(w.revisionsPerDocument, { min: 1, max: 3 });
  assert.equal(w.revisionsSaved, 4);
  assert.deepEqual(w.yamlBytes, { min: 40, max: 70 });
  const none = workloadRecord({
    documents: new Map(),
    sessions: 1,
    people: ["bea"],
  });
  assert.equal(none.revisionsPerDocument, null);
  assert.equal(none.yamlBytes, null);
  assert.match(BUDGET_STATUS, /proposed/);
});

test("the server log summary groups request-complete lines by server route", () => {
  const line = (route, durationMs, dbStatements, dbMs, method = "GET") => ({
    event: "request-complete",
    method,
    route,
    status: 200,
    durationMs,
    dbStatements,
    dbMs,
  });
  const routes = summarizeServerLog([
    line("documents.get", 10, 3, 2),
    line("documents.get", 30, 5, 4),
    line("documents.save", 50, 9, 8, "PUT"),
    { event: "server-started" },
    { event: "request-complete", route: "x", durationMs: "slow" },
    { event: "request-complete", durationMs: 5 },
  ]);
  assert.deepEqual(Object.keys(routes), [
    "GET documents.get",
    "PUT documents.save",
  ]);
  assert.deepEqual(routes["GET documents.get"], {
    count: 2,
    p50: 10,
    p95: 30,
    max: 30,
    dbStatementsP95: 5,
    dbStatementsMax: 5,
    dbMsP95: 4,
  });
  assert.equal(routes["PUT documents.save"].dbStatementsMax, 9);
  // A line without database cost still counts, with no statement figures.
  assert.equal(
    summarizeServerLog([
      { event: "request-complete", method: "GET", route: "r", durationMs: 1 },
    ])["GET r"].dbStatementsP95,
    null,
  );
});

test("the picture of a size is a PNG the server's upload check accepts, at least that large", () => {
  for (const size of [1024, 300_000, 512 * 1024]) {
    const png = pngOfSize(size);
    assert.ok(png.length >= size * 0.95, `${png.length} for ${size}`);
    const checked = validateImageUpload({
      bytes: new Uint8Array(png),
      declaredType: "image/png",
    });
    assert.equal(checked.ok, true, JSON.stringify(checked));
    assert.equal(checked.byteLength, png.length);
  }
  // Random content: two pictures of one size differ, so a read-back cannot match by chance.
  assert.notDeepEqual(pngOfSize(4096), pngOfSize(4096));
  for (const size of [1023, 16 * 2 ** 20 + 1, 2048.5])
    assert.throws(() => pngOfSize(size), /1 KiB to 16 MiB/);
});

test("picture transfers summarize per direction and fail under the floor or on a mismatch", () => {
  const transfers = [
    { direction: "upload", bytes: 2_000_000, ms: 1000 },
    { direction: "upload", bytes: 2_000_000, ms: 3000 },
    { direction: "download", bytes: 2_000_000, ms: 100 },
    { direction: "download", bytes: 0, ms: 10 },
  ];
  const summary = summarizePictures(transfers);
  assert.deepEqual(summary.upload, {
    count: 2,
    bytes: 4_000_000,
    mbPerSecond: 1,
    medianMBps: summary.upload.medianMBps,
    p95Ms: 3000,
  });
  assert.equal(summary.download.count, 1);
  assert.equal(summary.download.mbPerSecond, 20);
  assert.deepEqual(pictureFindings(summary), []);
  assert.deepEqual(summarizePictures([]), { upload: null, download: null });
  assert.deepEqual(pictureFindings({ upload: null, download: null }), [
    "no picture was uploaded",
    "no picture was read back",
  ]);
  const slow = summarizePictures([
    { direction: "upload", bytes: 500_000, ms: 1000 },
    { direction: "download", bytes: 1_000_000, ms: 1000 },
  ]);
  assert.deepEqual(pictureFindings(slow, 2), [
    `picture uploads: 0.5 MB/s is under ${PICTURE_BUDGETS.uploadMBps} MB/s`,
    `picture downloads: 1 MB/s is under ${PICTURE_BUDGETS.downloadMBps} MB/s`,
    "2 picture(s) read back with other bytes than were uploaded",
  ]);
});

test("the image stack's log yields its request-complete entries and skips other lines", () => {
  const line = (fields) => JSON.stringify({ level: "info", ...fields });
  assert.deepEqual(
    requestLogEntries([
      line({
        event: "request-complete",
        method: "GET",
        route: "/api/v1/assets/:id/content",
        status: 200,
        durationMs: 12,
        dbStatements: 2,
        dbMs: 3,
        person: "never copied",
      }),
      `2026-12-20T10:00:00Z ${line({ event: "request-complete", method: "POST", route: "/x", status: 201, durationMs: 5 })}`,
      line({ event: "server-ready" }),
      'plain text with "request-complete" but no JSON',
      "",
    ]),
    [
      {
        event: "request-complete",
        method: "GET",
        route: "/api/v1/assets/:id/content",
        status: 200,
        durationMs: 12,
        dbStatements: 2,
        dbMs: 3,
      },
      {
        event: "request-complete",
        method: "POST",
        route: "/x",
        status: 201,
        durationMs: 5,
        dbStatements: undefined,
        dbMs: undefined,
      },
    ],
  );
});
