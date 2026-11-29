import test, { after } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createByteStore } from "../../server/managed/byte-store.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { byteStoreConformance } from "../tests/helpers/byte-store-conformance.mjs";

/**
 * DG-403 storage port (contract E3, criteria 2, 4 and 5): the conformance
 * suite against the `database` adapter on a real PostgreSQL store, in a
 * database of its own. The referencing row is a real asset_objects row, so
 * the asset_bytes foreign key and byte check apply.
 */
const connectionString = process.env.ATLAS_DB_TEST_URL;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(
    process.env.ATLAS_DB_TEST_CONTAINER ?? "",
  ) ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

// Nothing listens on port 1: the store cannot be reached.
const UNREACHABLE =
  "postgres://atlas_unreachable:unreachable-credential@127.0.0.1:1/atlas";
let shared;
function database() {
  shared ??= (async () => {
    const admin = new pg.Client({ connectionString });
    await admin.connect();
    const name = `atlas_byte_store_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(connectionString);
    url.pathname = `/${name}`;
    await migrateManaged({ connectionString: url.href, ssl: false });
    const store = createPostgresStore({
      connectionString: url.href,
      ssl: false,
    });
    const down = createPostgresStore({
      connectionString: UNREACHABLE,
      ssl: false,
    });
    return { admin, name, url, store, down };
  })();
  return shared;
}
after(async () => {
  if (!shared) return;
  const { admin, name, store, down } = await shared;
  await store.close();
  await down.close();
  await admin.query(`DROP DATABASE IF EXISTS ${name}`);
  await admin.end();
});

byteStoreConformance({
  test,
  name: "database adapter (PostgreSQL)",
  makeHarness: async () => {
    const { url, store, down } = await database();
    return {
      byteStore: createByteStore({ config: { adapter: "database" }, store }),
      write: (fn) => store.transaction(fn),
      reference: (tx, objectKey, bytes) =>
        tx.assets.createValidated({
          objectKey,
          contentHash: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
          byteLength: bytes.length,
          contentType: "image/png",
        }),
      unreachable: () => createByteStore({ store: down }),
      secrets: [
        url.href,
        connectionString,
        UNREACHABLE,
        "unreachable-credential",
        ...(url.password ? [decodeURIComponent(url.password)] : []),
      ],
    };
  },
});
