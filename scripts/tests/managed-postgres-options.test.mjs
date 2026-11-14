import test from "node:test";
import assert from "node:assert/strict";
import { postgresPoolOptions } from "../../server/managed/postgres-options.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";

const connectionString = "postgres://atlas@db.example.test/atlas";

test("idle pool connections stay ten minutes with TCP keepalive", () => {
  const options = postgresPoolOptions({ connectionString });
  assert.equal(options.idleTimeoutMillis, 600000);
  assert.equal(options.keepAlive, true);
  assert.equal(options.keepAliveInitialDelayMillis, 60000);
});

test("the pool idle time stays configurable within its bounds", () => {
  assert.equal(
    postgresPoolOptions({ connectionString, timeouts: { poolIdleMs: 30000 } })
      .idleTimeoutMillis,
    30000,
  );
  for (const poolIdleMs of [0, 3600001, 1.5])
    assert.throws(
      () => postgresPoolOptions({ connectionString, timeouts: { poolIdleMs } }),
      (e) => e instanceof StoreError && e.code === "invalid-store-config",
    );
});
