import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createManagedServer, shutdownManagedServer } from "./app.mjs";
import { loadManagedConfig } from "./config.mjs";
import { logSafely, structuredLogger } from "./http.mjs";

/**
 * Composes managed services only when the deployment configured them. The
 * composition module (and its database/identity libraries) is loaded lazily:
 * an unconfigured process or a runtime that cannot load it serves with no
 * dependencies, so readiness stays 503 and protected routes stay refused.
 */
export async function composeFromConfig(config, logger, compose) {
  const services = config.services;
  if (!services?.store && !services?.identity)
    return { dependencies: {}, close: async () => {} };
  try {
    const composeServices =
      compose ?? (await import("./composition.mjs")).composeManagedServices;
    // DG-259: the shipped catalog icons a product created from an entry copies.
    const composed = composeServices({
      services,
      logger,
      iconRoot: config.distDir ? resolve(config.distDir, "icons") : null,
      // DG-309: the release whose note names the feedback it fixed.
      releaseVersion: config.releaseVersion ?? null,
    });
    // DG-108: an empty tenant catalog is filled from the release once; a failure only logs a code.
    if (typeof composed?.seedCatalog === "function")
      await composed.seedCatalog().catch(() => {});
    // DG-245: search index rows for older documents, in the background
    // (saves keep the index current meanwhile); it never throws.
    if (typeof composed?.indexSearchText === "function")
      void composed.indexSearchText();
    // DG-309: the feedback this release fixed is marked and its submitters
    // told in the inbox, once, in the background; it never throws.
    if (typeof composed?.announceFeedbackFixes === "function")
      void composed.announceFeedbackFixes();
    // DG-339: a release started for the first time tells every signed-in
    // page once (release.available), in the background; it never throws.
    if (typeof composed?.announceRelease === "function")
      void composed.announceRelease();
    // DG-217: the daily jobs (statistics rollup catch-up now, then once per
    // UTC day) run in the background; a failing job only logs a code.
    if (typeof composed?.startDailyJobs === "function")
      void composed.startDailyJobs();
    return composed;
  } catch {
    logSafely(logger, {
      event: "managed-services-unavailable",
      code: "composition-failed",
    });
    return { dependencies: {}, close: async () => {} };
  }
}

export async function startManagedServer({
  config = loadManagedConfig(),
  logger = structuredLogger,
  dependencies,
  ...options
} = {}) {
  const composed = dependencies
    ? { dependencies, close: async () => {} }
    : await composeFromConfig(config, logger);
  let server;
  try {
    server = await createManagedServer({
      ...options,
      config,
      logger,
      dependencies: composed.dependencies,
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
  } catch (error) {
    await composed.close();
    throw error;
  }
  server.once("close", () => void composed.close());
  logSafely(logger, {
    event: "server-started",
    mode: "managed",
    host: config.host,
    port: server.address().port,
  });
  return server;
}

/**
 * The process-level lifecycle of the managed server: SIGTERM and SIGINT stop it
 * gracefully (no new connections, in-flight requests finish, then the services
 * close and the process exits with code 0); a server error stops it with code 1.
 * Exported so the shutdown tests drive exactly the handlers `node start.mjs` installs.
 */
export function installProcessLifecycle(
  server,
  { proc = process, logger = structuredLogger, shutdownServer } = {},
) {
  const stop = shutdownServer ?? shutdownManagedServer;
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    logSafely(logger, { event: "server-stopping", mode: "managed" });
    void stop(server).then(() => {
      proc.exitCode = 0;
    });
  };
  proc.on("SIGTERM", shutdown);
  proc.on("SIGINT", shutdown);
  server.on("error", () => {
    logSafely(logger, { event: "server-failed", code: "runtime-failed" });
    void stop(server).then(() => {
      proc.exitCode = 1;
    });
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    installProcessLifecycle(await startManagedServer());
  } catch {
    logSafely(structuredLogger, {
      event: "server-failed",
      code: "startup-failed",
    });
    process.exitCode = 1;
  }
}
