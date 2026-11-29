import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createByteStore,
  createDatabaseByteStore,
} from "../../server/managed/byte-store.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import { StoreError, storeError } from "../../server/managed/store-errors.mjs";
import { byteStoreConformance } from "./helpers/byte-store-conformance.mjs";

/**
 * DG-403 storage port: the conformance suite against the `database`
 * adapter over an in-memory model of the managed store that keeps the
 * asset_bytes rules (bytes only for a row of the same key, length and
 * SHA-256 checked, committed or rolled back with their transaction). The
 * same suite runs against PostgreSQL in
 * scripts/integration/managed-byte-store.test.mjs.
 */
const SECRET = "postgres://atlas:hunter2-secret@db.internal:5432/atlas";

const connection = () => new Promise((resolve) => setImmediate(resolve));

function memoryStore({ reachable = true } = {}) {
  const rows = new Map();
  const bytes = new Map();
  const down = () => {
    throw new StoreError("unavailable");
  };
  function transaction(staged) {
    const objects = (k) => staged?.rows.get(k) ?? rows.get(k);
    const stored = (k) => staged?.bytes.get(k) ?? bytes.get(k);
    return {
      write() {
        if (!staged) throw new StoreError("invalid-input");
      },
      assetBytes: {
        async put(objectKey, data) {
          this.owner.write();
          const row = objects(objectKey);
          const hash = `sha256:${createHash("sha256").update(data).digest("hex")}`;
          if (
            !row ||
            row.byteLength !== data.length ||
            row.contentHash !== hash
          )
            throw new StoreError("invalid-input");
          if (stored(objectKey)) throw new StoreError("conflict");
          staged.bytes.set(objectKey, Buffer.from(data));
        },
        async get(objectKey) {
          const found = stored(objectKey);
          if (!found) throw new StoreError("not-found");
          return Buffer.from(found);
        },
        async chunk(objectKey, offset, length) {
          const found = stored(objectKey);
          if (!found) throw new StoreError("not-found");
          return {
            bytes: Buffer.from(found.subarray(offset, offset + length)),
            total: found.length,
          };
        },
      },
      reference(objectKey, data) {
        staged.rows.set(objectKey, {
          byteLength: data.length,
          contentHash: `sha256:${createHash("sha256").update(data).digest("hex")}`,
        });
      },
    };
  }
  const bind = (tx) => {
    tx.assetBytes.owner = tx;
    return tx;
  };
  return {
    secrets: [SECRET, "hunter2-secret"],
    connectionString: SECRET,
    // As the PostgreSQL store: each call waits for its connection (a turn
    // of the event loop), and an error that is not a StoreError leaves as
    // `store-unavailable` (store-errors.mjs `storeError`).
    async read(fn) {
      await connection();
      try {
        if (!reachable) down();
        return await fn(bind(transaction(null)));
      } catch (error) {
        throw storeError(error);
      }
    },
    async transaction(fn) {
      await connection();
      try {
        if (!reachable) down();
        const staged = { rows: new Map(), bytes: new Map() };
        const result = await fn(bind(transaction(staged)));
        for (const [k, v] of staged.rows) rows.set(k, v);
        for (const [k, v] of staged.bytes) bytes.set(k, v);
        return result;
      } catch (error) {
        throw storeError(error);
      }
    },
    async ready() {
      return reachable;
    },
  };
}

byteStoreConformance({
  test,
  name: "database adapter (in-memory store model)",
  makeHarness: async () => {
    const store = memoryStore();
    return {
      byteStore: createByteStore({ config: undefined, store }),
      write: (fn) => store.transaction(fn),
      reference: (tx, objectKey, data) => tx.reference(objectKey, data),
      unreachable: () =>
        createByteStore({
          config: { adapter: "database" },
          store: memoryStore({ reachable: false }),
        }),
      secrets: store.secrets,
    };
  },
});

test("createByteStore picks database by default and refuses any other adapter", () => {
  const store = memoryStore();
  assert.equal(createByteStore({ store }).adapter, "database");
  assert.equal(
    createByteStore({ config: { adapter: "database" }, store }).adapter,
    "database",
  );
  for (const adapter of ["s3", "filesystem", "", "Database"])
    assert.throws(
      () => createByteStore({ config: { adapter }, store }),
      /Invalid storage adapter/,
      adapter,
    );
  assert.throws(() => createDatabaseByteStore({}), /managed store/);
});

test("ready is false when the store's own probe fails or throws", async () => {
  const throwing = createDatabaseByteStore({
    store: {
      read: async () => {},
      ready: async () => {
        throw new Error(`connect failed ${SECRET}`);
      },
    },
  });
  assert.equal(await throwing.ready(), false);
  const probeless = createDatabaseByteStore({
    store: { read: async () => {} },
  });
  assert.equal(await probeless.ready(), false);
});

test("ATLAS_STORAGE: unset or database composes as today; any other value stops the server", () => {
  assert.equal(
    Object.hasOwn(loadManagedConfig({}).services, "storage"),
    false,
    "no key set: no storage member",
  );
  assert.equal(
    Object.hasOwn(loadManagedConfig({ ATLAS_STORAGE: "" }).services, "storage"),
    false,
  );
  assert.deepEqual(
    loadManagedConfig({ ATLAS_STORAGE: "database" }).services.storage,
    { adapter: "database" },
  );
  for (const value of ["s3", "filesystem", "DATABASE", "database "])
    assert.throws(
      () => loadManagedConfig({ ATLAS_STORAGE: value }),
      /ATLAS_STORAGE accepts only database\./,
      value,
    );
});
