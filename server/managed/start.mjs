import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createManagedServer, shutdownManagedServer } from "./app.mjs";
import {
  ManagedConfigError,
  loadManagedConfig,
  organizationOverride,
} from "./config.mjs";
import { setOrganizationOverride } from "./organization.mjs";
import { logSafely, structuredLogger } from "./http.mjs";
import {
  IdentityProviderKindError,
  identityProviderKind,
} from "./identity-port/contract.mjs";

// Composition failed: only a code, plus the configured identity adapter kind
// when that kind was the reason (a D2 provider-shaped kind, else its type).
function compositionFailed(logger, error) {
  const kind =
    error instanceof IdentityProviderKindError
      ? {
          reason: "identity-provider",
          ...(error.identityProvider !== null
            ? { identityProvider: error.identityProvider }
            : { identityProviderType: error.identityProviderType }),
        }
      : {};
  logSafely(logger, {
    event: "managed-services-unavailable",
    code: "composition-failed",
    ...kind,
  });
  return { dependencies: {}, close: async () => {} };
}

/**
 * Composes managed services only when the deployment configured them. The
 * composition module (and its database/identity libraries) is loaded lazily:
 * an unconfigured process or a runtime that cannot load it serves with no
 * dependencies, so readiness stays 503 and protected routes stay refused.
 */
export async function composeFromConfig(config, logger, compose) {
  const services = config.services;
  // A configured identity adapter kind is checked even when nothing else is
  // configured, so an unknown kind is always logged by name.
  try {
    identityProviderKind(services?.identityProvider);
  } catch (error) {
    return compositionFailed(logger, error);
  }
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
    // DG-401: while setup is open (empty database), a new one-time setup
    // token is issued and logged once; it never throws.
    if (typeof composed?.issueSetupToken === "function")
      await composed.issueSetupToken().catch(() => {});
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
  } catch (error) {
    return compositionFailed(logger, error);
  }
}

/**
 * DG-401 slice C1: the configuration a process starts with. With a database
 * configured, a completed setup's stored settings fill what the environment
 * leaves unset (setup-apply.mjs, loaded only then); it throws a
 * ManagedConfigError, and Atlas does not start, when they cannot be read
 * (after about 30 s of tries) or opened. `options` reach
 * configWithStoredSetup. Without a database it is the environment's alone,
 * as before.
 */
export async function startupConfig(env = process.env, options = {}) {
  // DG-509: a check that the stored settings can satisfy (email and
  // password off needs Google or single sign-on) waits for them.
  const base = loadManagedConfig(env, { storedSetupFollows: true });
  if (!base.services?.store) return loadManagedConfig(env);
  const { configWithStoredSetup } = await import("./setup-apply.mjs");
  return configWithStoredSetup(env, options);
}

export async function startManagedServer({
  config: given,
  logger = structuredLogger,
  dependencies,
  ...options
} = {}) {
  const config = given ?? (await startupConfig());
  // The organization's names that email (and, with slice C2, the browser)
  // use instead of the organization pack's.
  setOrganizationOverride(organizationOverride(config));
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
    // DG-81: which release is running, from the validated configuration.
    releaseVersion: config.releaseVersion ?? null,
    releaseCommit: config.releaseCommit ?? null,
    release: config.release ?? null,
    edition: config.edition ?? null,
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
  } catch (error) {
    // A setting that stops the server is named (and its value, when it is
    // not a secret); any other failure logs only the code.
    logSafely(structuredLogger, {
      event: "server-failed",
      code: "startup-failed",
      ...(error instanceof ManagedConfigError
        ? {
            reason: error.reason ?? "invalid-setting",
            setting: error.setting,
            ...(error.value !== undefined ? { value: error.value } : {}),
            // A stored-setup refusal's sentence names only setting keys.
            ...(error.reason !== undefined ? { message: error.message } : {}),
          }
        : {}),
    });
    process.exitCode = 1;
  }
}
