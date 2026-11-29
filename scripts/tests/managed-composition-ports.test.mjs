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
import { createMediaServices } from "../../server/managed/media-services.mjs";
import { managedRouteFragments } from "../../server/managed/routes/index.mjs";
import { createScheduler } from "../../server/managed/scheduler.mjs";
import { RUN_DUE_PATH } from "../../server/managed/scheduler-trigger.mjs";
import { configInput } from "./helpers/identity-harness.mjs";

/**
 * DG-403: composition builds the scheduler port (createScheduler, with the
 * database job ledger where the services compose) and the byte store port
 * (createByteStore), each from its setting; and no `/internal/` path is
 * mounted while the run-due trigger's MCP disposition is open (owner
 * 2026-11-29).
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
  await plain.startDailyJobs();
  await plain.close();
  assert.deepEqual(schedulerEvents(quiet), []);

  // External: the trigger is not mounted, so its start says no job will run.
  const logs = [];
  const external = composeManagedServices({
    services: { scheduler: { adapter: "external", token: TOKEN } },
    logger: (e) => logs.push(e),
  });
  assert.deepEqual(schedulerEvents(logs), []);
  await external.startDailyJobs();
  await external.close();
  assert.deepEqual(schedulerEvents(logs), [
    { event: "scheduler-trigger-not-mounted" },
  ]);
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

test("no path under /internal/ is mounted until the run-due trigger has an MCP disposition", async (t) => {
  for (const route of managedRouteFragments.flat())
    assert.ok(
      !route.path.toLowerCase().startsWith("/internal/"),
      `${route.method} ${route.path}`,
    );

  const dir = await mkdtemp(join(tmpdir(), "atlas-internal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "dist"));
  await writeFile(join(dir, "dist/index.html"), "<!doctype html>");
  await writeFile(
    join(dir, "dist/.atlas-managed-build.json"),
    '{"version":1,"mode":"managed"}',
  );
  const config = {
    ...loadManagedConfig({}),
    distDir: join(dir, "dist"),
    port: 0,
  };
  // Unmounted, these paths get the server's answer for any path outside
  // /api: a POST is 405 (only GET and HEAD are served there), a GET 404.
  // A mounted trigger would answer 200, 401, 403 or 404 instead.
  const probe = async (dependencies) => {
    const server = await createManagedServer({
      config,
      dependencies,
      logger: () => {},
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => shutdownManagedServer(server, { graceMs: 100 }));
    const { port } = server.address();
    for (const path of [RUN_DUE_PATH, "/internal/", "/INTERNAL/jobs/run-due"]) {
      const headers = { authorization: `Bearer ${TOKEN}` };
      const post = await call(port, path, { method: "POST", headers });
      assert.equal(post.status, 405, `POST ${path}`);
      assert.equal(post.allow, "GET, HEAD");
      assert.equal(JSON.parse(post.body).code, "method-not-allowed");
      const get = await call(port, path, { headers });
      assert.equal(get.status, 404, `GET ${path}`);
      assert.equal(JSON.parse(get.body).code, "not-found");
    }
  };

  // A usable external scheduler with a job, where the trigger route reads it
  // (dependencies.scheduler, scheduler-trigger.mjs): were the route mounted,
  // the right token would run it.
  const ran = [];
  const scheduler = createScheduler({
    config: { adapter: "external", token: TOKEN },
  });
  scheduler.register("probe", async () => {
    ran.push("probe");
  });
  await scheduler.start();
  await probe({ scheduler });
  assert.deepEqual(ran, []);

  // The server as it is composed for an external setting.
  const composed = composeManagedServices({
    services: { scheduler: { adapter: "external", token: TOKEN } },
    logger: () => {},
  });
  t.after(() => composed.close());
  await probe(composed.dependencies);
  await scheduler.stop();
});
