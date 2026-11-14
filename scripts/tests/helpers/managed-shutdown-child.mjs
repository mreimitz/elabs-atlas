/**
 * Child process of scripts/integration/managed-shutdown.test.mjs: the managed
 * server against a real PostgreSQL database, with the same process lifecycle
 * (SIGTERM/SIGINT handlers) that `node server/managed/start.mjs` installs.
 * Only identity is a test stand-in: the development identity provider, through
 * the explicit composition seam, because no Entra tenant exists in a test.
 *
 * Environment: ATLAS_DEV_IDENTITY=1 (set by the test; the provider module
 * refuses to load without it), ATLAS_SHUTDOWN_DB_URL, ATLAS_SHUTDOWN_ENGINE_DIR,
 * ATLAS_SHUTDOWN_DIST_DIR, ATLAS_SHUTDOWN_PORT.
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createPostgresStore } from "../../../server/managed/postgres.mjs";
import { composeManagedServices } from "../../../server/managed/composition.mjs";
import { createContentServices } from "../../../server/managed/content-services.mjs";
import { createContentCompatibility } from "../../../server/managed/content-compatibility.mjs";
import { createCatalogCompatibility } from "../../../server/managed/catalog-compatibility.mjs";
import { createDevelopmentIdentityProvider } from "../../../server/managed/dev-identity.mjs";
import {
  installProcessLifecycle,
  startManagedServer,
} from "../../../server/managed/start.mjs";

const port = Number(process.env.ATLAS_SHUTDOWN_PORT);
const provider = createDevelopmentIdentityProvider({
  listenHost: "127.0.0.1",
  origin: `http://127.0.0.1:${port}`,
});
const store = createPostgresStore({
  connectionString: process.env.ATLAS_SHUTDOWN_DB_URL,
  ssl: false,
});
const engine = await import(
  pathToFileURL(
    join(process.env.ATLAS_SHUTDOWN_ENGINE_DIR, "content-engine.mjs"),
  ).href
);
const compatibility = {
  contentCompatibility: createContentCompatibility({
    loadEngine: () => engine,
  }),
  catalogCompatibility: createCatalogCompatibility({
    loadEngine: () => engine,
  }),
};
const composed = composeManagedServices({
  services: {
    store: null,
    identity: provider.identityInput,
    cursorKeys: `it:${Buffer.alloc(32, 5).toString("base64url")}`,
  },
  seams: {
    store,
    identityProvider: provider,
    administratorEvidence: provider.administratorEvidence,
    loadEngine: () => engine,
    createContentServices: (config) =>
      createContentServices({ ...config, ...compatibility }),
  },
});
// As start.mjs does for a configured deployment: fill an empty tenant catalog once.
await composed.seedCatalog().catch(() => {});
const server = await startManagedServer({
  config: {
    host: "127.0.0.1",
    port,
    distDir: process.env.ATLAS_SHUTDOWN_DIST_DIR,
    releaseVersion: "test",
    releaseCommit: null,
  },
  dependencies: composed.dependencies,
});
// As start.mjs does: the services close when the server has closed.
// The seam store belongs to this caller (a composed one is closed by composed.close()).
server.once("close", () => void composed.close().then(() => store.close()));
installProcessLifecycle(server);
