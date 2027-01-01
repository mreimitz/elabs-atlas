import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { createAssetServices } from "../../server/managed/asset-services.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { createContentServices } from "../../server/managed/content-services.mjs";
import { createMediaServices } from "../../server/managed/media-services.mjs";
import { createReviewServices } from "../../server/managed/review-services.mjs";
import { managedRouteFragments } from "../../server/managed/routes/index.mjs";
import { createScheduler } from "../../server/managed/scheduler.mjs";
import { RUN_DUE_PATH } from "../../server/managed/scheduler-trigger.mjs";
import { tableProblems } from "../../server/managed/table-graph.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

/**
 * DG-403: composition builds the scheduler port (createScheduler, with the
 * database job ledger where the services compose) and the byte store port
 * (createByteStore), each from its setting; and the run-due trigger is
 * mounted (owner 2026-11-30, excluded from MCP), the one path under
 * `/internal/`, reachable only with the job token and never with a cookie.
 */
const cursorKeys = `k1:${"A".repeat(43)}`;
const TOKEN = "t".repeat(40);

/** A store whose transactions see only the job ledger's repository. */
function ledgerStore() {
  const recorded = [];
  const scheduledJobs = {
    lastDays: async (names) =>
      new Map(names.map((name) => [name, "2026-11-28"])),
    record: async (name, day) => {
      recorded.push([name, day]);
    },
  };
  return {
    recorded,
    store: {
      ready: async () => true,
      read: async (work) => work({ scheduledJobs }),
      transaction: async (work) => work({ scheduledJobs }),
      close: async () => {},
    },
  };
}

const schedulerEvents = (logs) =>
  logs.filter((entry) => String(entry?.event).startsWith("scheduler-"));

test("composition selects the scheduler adapter from its setting", async () => {
  // Unset: the in-process adapter, as before; nothing to report.
  const quiet = [];
  const plain = composeManagedServices({ logger: (e) => quiet.push(e) });
  // No trigger target either: the run-due route answers 404.
  assert.equal(plain.dependencies.scheduler, undefined);
  await plain.startDailyJobs();
  await plain.close();
  assert.deepEqual(schedulerEvents(quiet), []);

  // External: the trigger is mounted (owner 2026-11-30), so its start no
  // longer warns that no job will run; the route reads this scheduler.
  const logs = [];
  const external = composeManagedServices({
    services: { scheduler: { adapter: "external", token: TOKEN } },
    logger: (e) => logs.push(e),
  });
  assert.deepEqual(schedulerEvents(logs), []);
  assert.equal(external.dependencies.scheduler.adapter, "external");
  assert.equal(external.dependencies.scheduler.acceptsToken(TOKEN), true);
  await external.startDailyJobs();
  await external.close();
  assert.deepEqual(schedulerEvents(logs), []);
  assert.ok(!JSON.stringify(logs).includes(TOKEN));

  // A setting that is not usable never stops composition; it logs a reason.
  const bad = [];
  const unknown = composeManagedServices({
    services: { scheduler: { adapter: "cron", token: "" } },
    logger: (e) => bad.push(e),
  });
  await unknown.startDailyJobs();
  await unknown.close();
  assert.deepEqual(schedulerEvents(bad), [
    { event: "scheduler-unavailable", reason: "unknown-adapter" },
  ]);
});

test("where the services compose, the daily jobs record their day in the database ledger", async () => {
  const seen = [];
  const spy = (options) => {
    seen.push(options);
    return createScheduler(options);
  };
  const { recorded, store } = ledgerStore();
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    seams: { store, createDailyJobs: spy },
  });
  assert.equal(seen.length, 1);
  const [{ ledger, config }] = seen;
  assert.equal(config, undefined);
  assert.equal(typeof ledger?.record, "function");
  // The ledger is the store's: a record is one transaction on its table.
  await ledger.record("stats-rollup", "2026-11-29");
  assert.deepEqual(recorded, [["stats-rollup", "2026-11-29"]]);
  assert.deepEqual(
    await ledger.lastDays(["access-marks"]),
    new Map([["access-marks", "2026-11-28"]]),
  );
  await composed.close();

  // Without the services there are no jobs, and the ledger stays in process.
  const bare = [];
  const none = composeManagedServices({
    seams: {
      createDailyJobs: (options) => {
        bare.push(options);
        return createScheduler(options);
      },
    },
  });
  assert.equal(bare.length, 1);
  assert.equal(bare[0].ledger, undefined);
  await none.close();
});

test("composition builds one byte store from its setting for every asset service", async () => {
  const stores = [];
  const { store } = ledgerStore();
  const composed = composeManagedServices({
    services: {
      identity: configInput,
      cursorKeys,
      storage: { adapter: "database" },
    },
    seams: {
      store,
      createAssetServices: (options) => {
        stores.push(options.byteStore);
        return createAssetServices(options);
      },
      createMediaServices: (options) => {
        stores.push(options.byteStore);
        return createMediaServices(options);
      },
    },
  });
  assert.equal(stores.length, 2);
  assert.equal(stores[0].adapter, "database");
  assert.equal(stores[0], stores[1]);
  await composed.close();

  // Any other adapter refuses to compose (config.mjs refuses it first).
  assert.throws(
    () =>
      composeManagedServices({
        services: {
          identity: configInput,
          cursorKeys,
          storage: { adapter: "blob" },
        },
        seams: { store: ledgerStore().store },
      }),
    /Invalid storage adapter/,
  );
});

function call(port, path, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            allow: res.headers.allow,
            authenticate: res.headers["www-authenticate"],
            body: Buffer.concat(chunks).toString(),
          }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function serving(t, dependencies) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-internal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const server = await createManagedServer({
    config: { ...loadManagedConfig({}), distDir: join(dir, "dist"), port: 0 },
    dependencies,
    logger: () => {},
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
  return server.address().port;
}

const code = (response) => JSON.parse(response.body).code;

test("the run-due trigger is the one mounted path under /internal/; every other one answers as any path outside /api", async (t) => {
  for (const route of managedRouteFragments.flat())
    assert.ok(
      !route.path.toLowerCase().startsWith("/internal/"),
      `${route.method} ${route.path}`,
    );
  const ran = [];
  const scheduler = createScheduler({
    config: { adapter: "external", token: TOKEN },
  });
  scheduler.register("probe", async () => {
    ran.push("probe");
  });
  t.after(() => scheduler.stop());
  const port = await serving(t, { scheduler });
  const headers = { authorization: `Bearer ${TOKEN}` };
  for (const path of [
    "/internal/",
    "/INTERNAL/jobs/run-due",
    "/internal/jobs/run-due/",
    "/internal/jobs/run-due-now",
  ]) {
    const post = await call(port, path, { method: "POST", headers });
    assert.equal(post.status, 405, `POST ${path}`);
    assert.equal(post.allow, "GET, HEAD");
    assert.equal(code(post), "method-not-allowed");
    const get = await call(port, path, { headers });
    assert.equal(get.status, 404, `GET ${path}`);
    assert.equal(code(get), "not-found");
  }
  assert.deepEqual(ran, []);
  // The mounted path itself answers: the right token runs the due jobs once.
  const mounted = await call(port, RUN_DUE_PATH, { method: "POST", headers });
  assert.equal(mounted.status, 200, `POST ${RUN_DUE_PATH}`);
  assert.deepEqual(JSON.parse(mounted.body), { ran: ["probe"], failed: [] });
  assert.deepEqual(ran, ["probe"]);
});

test("contract E2 criterion 4 through the server: the mounted trigger refuses a missing or wrong job token and any session cookie, and runs the due jobs once for the right token", async (t) => {
  const ran = [];
  const scheduler = createScheduler({
    config: { adapter: "external", token: TOKEN },
    clock: () => Date.parse("2026-11-30T06:00:00Z"),
  });
  scheduler.register("probe", async () => {
    ran.push("probe");
  });
  t.after(() => scheduler.stop());
  const port = await serving(t, { scheduler });
  const post = (headers) =>
    call(port, RUN_DUE_PATH, { method: "POST", headers });

  // No token, a malformed one, a wrong one of the same length, another scheme.
  for (const authorization of [
    undefined,
    "Bearer",
    `Bearer ${"u".repeat(TOKEN.length)}`,
    `Bearer ${TOKEN}x`,
    `Basic ${Buffer.from(`atlas:${TOKEN}`).toString("base64")}`,
  ]) {
    const refused = await post(authorization ? { authorization } : {});
    assert.equal(refused.status, 401, String(authorization));
    assert.equal(code(refused), "job-token-invalid");
    assert.equal(refused.authenticate, "Bearer");
  }
  // A session cookie never reaches it: alone, or beside the right token.
  for (const headers of [
    { cookie: "__Host-atlas_session=signed-in-session" },
    {
      cookie: "__Host-atlas_session=signed-in-session",
      authorization: `Bearer ${TOKEN}`,
    },
    { cookie: "", authorization: `Bearer ${TOKEN}` },
  ]) {
    const refused = await post(headers);
    assert.equal(refused.status, 403, JSON.stringify(headers));
    assert.equal(code(refused), "cookie-refused");
  }
  const get = await call(port, RUN_DUE_PATH, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(get.status, 405);
  assert.equal(get.allow, "POST");
  assert.deepEqual(ran, []);

  // The right token runs what is due; a second call that day finds nothing.
  const first = await post({ authorization: `bearer ${TOKEN}` });
  assert.equal(first.status, 200);
  assert.deepEqual(JSON.parse(first.body), { ran: ["probe"], failed: [] });
  const second = await post({ authorization: `Bearer ${TOKEN}` });
  assert.equal(second.status, 200);
  assert.deepEqual(JSON.parse(second.body), { ran: [], failed: [] });
  assert.deepEqual(ran, ["probe"]);
});

test("the composed server mounts the trigger for an external setting, and answers 404 with the in-process default, running nothing a second time", async (t) => {
  // As composed for ATLAS_SCHEDULER=external (no services, so no jobs).
  const external = composeManagedServices({
    services: { scheduler: { adapter: "external", token: TOKEN } },
    logger: () => {},
  });
  t.after(() => external.close());
  const externalPort = await serving(t, external.dependencies);
  const missing = await call(externalPort, RUN_DUE_PATH, { method: "POST" });
  assert.equal(missing.status, 401);
  assert.equal(code(missing), "job-token-invalid");
  const accepted = await call(externalPort, RUN_DUE_PATH, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(accepted.status, 200);
  assert.deepEqual(JSON.parse(accepted.body), { ran: [], failed: [] });

  // The in-process default (unset, as composed) and a server without
  // services: the route does not exist, whatever the token, so a platform
  // timer can never run the timer's jobs a second time.
  const inProcess = composeManagedServices({
    services: { scheduler: { adapter: "in-process", token: TOKEN } },
    logger: () => {},
  });
  t.after(() => inProcess.close());
  const plain = composeManagedServices({ logger: () => {} });
  t.after(() => plain.close());
  const ran = [];
  const timer = createScheduler({ config: { adapter: "in-process" } });
  timer.register("probe", async () => {
    ran.push("probe");
  });
  t.after(() => timer.stop());
  for (const dependencies of [
    inProcess.dependencies,
    plain.dependencies,
    { scheduler: timer },
    {},
  ]) {
    const port = await serving(t, dependencies);
    const answer = await call(port, RUN_DUE_PATH, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(answer.status, 404);
    assert.equal(code(answer), "not-found");
  }
  assert.deepEqual(ran, []);
});

test("a refused automatic publication answers null and logs only its code", async () => {
  const logged = [];
  let publishPublic;
  const composed = composeManagedServices({
    services: { identity: configInput, cursorKeys },
    logger: (entry) => logged.push(entry),
    seams: {
      store: ledgerStore().store,
      createContentServices: (config) => {
        publishPublic = config.publishPublic;
        return createContentServices(config);
      },
      createReviewServices: (config) => ({
        ...createReviewServices(config),
        publishPublicHead: async () => {
          throw tableProblems([
            { code: "answer-missing", path: "columns[0]", message: "Secret." },
          ]);
        },
      }),
    },
  });
  const ids = { requestId: "request-1", documentId: "document-1" };
  assert.equal(await publishPublic({ actor: {}, ...ids }), null);
  assert.deepEqual(
    logged.filter((entry) => entry.event === "public-auto-publish-failed"),
    [{ event: "public-auto-publish-failed", ...ids, code: "invalid-content" }],
  );
  await composed.close();
});
