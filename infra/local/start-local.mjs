import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  createManagedServer,
  shutdownManagedServer,
} from "../../server/managed/app.mjs";
import { composeManagedServices } from "../../server/managed/composition.mjs";
import { loadManagedConfig } from "../../server/managed/config.mjs";
import {
  DEVELOPMENT_GROUPS,
  createDevelopmentIdentityProvider,
} from "../../server/managed/dev-identity.mjs";
import { logSafely, structuredLogger } from "../../server/managed/http.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { managedCookies } from "../../server/managed/routes/transport.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { starterContentRoot } from "../../server/managed/starter-seed.mjs";
import { createStarterContentServices } from "../../server/managed/starter-content-services.mjs";
import { createLocalOperationsRoute } from "./operations-gateway.mjs";

/**
 * Entry point of the local Docker stack (DG-102; compose.yaml, infra/local/Dockerfile).
 *
 * The managed server as Azure runs it (the same configuration loader, composition,
 * store, policy and routes) with the development identity provider in automatic
 * single-user mode instead of Entra: everyone who reaches it is LOCAL_OWNER, an
 * administrator. There is no sign-in, so the only protection is that compose.yaml
 * publishes the port on the host's loopback only.
 *
 * Requests: the provider's sign-in requests first; then a page load without a live
 * session goes to sign-in, which completes at once and comes back; a page load on a
 * loopback alias (127.0.0.1, [::1]) goes to the configured origin, whose host the
 * sign-in requires. Everything else is the managed server's own handler.
 *
 * Environment: the managed server's variables (store, cursor keys, API key pepper,
 * MCP switch) plus ATLAS_LOCAL_ORIGIN, the browser origin (http://localhost:<port>).
 * The image sets ATLAS_DEV_IDENTITY=1 and ATLAS_DEV_IDENTITY_CONTAINER=1.
 */

export const LOCAL_OWNER = Object.freeze({
  key: "owner",
  objectId: "de000000-0000-4000-8000-000000000009",
  displayName: "Local owner",
  description: "Administrator of this local installation",
  groupIds: Object.freeze([
    DEVELOPMENT_GROUPS.employees,
    DEVELOPMENT_GROUPS.administrators,
  ]),
});

/**
 * DG-104 completion marker as a file (on the stack's volume). Present means a run ended
 * with nothing left to do; it is written atomically (temporary file, then rename).
 */
export function fileCompletionMarker(statePath, clock = Date.now) {
  return Object.freeze({
    done: () =>
      readFile(statePath, "utf8").then(
        () => true,
        (error) => {
          if (error?.code === "ENOENT") return false;
          throw error;
        },
      ),
    record: async (summary) => {
      await mkdir(dirname(statePath), { recursive: true });
      const temporary = `${statePath}.${process.pid}.tmp`;
      await writeFile(
        temporary,
        `${JSON.stringify({ version: 1, completedAt: new Date(clock()).toISOString(), items: summary.items })}\n`,
      );
      await rename(temporary, statePath);
    },
  });
}

/**
 * The local stack's starter content (server/managed/starter-seed.mjs), seeded at every
 * start as the provider's single local owner, an administrator of the development
 * provider. The shared seed grants every new starter folder to everyone signed in to
 * Atlas (DG-109 step 2b). The file marker (`statePath`) keeps its DG-104 meaning; a run
 * that completes also records the database marker of the hosted one-click action as the
 * local owner, so hosted Home never offers "Add starter content" on this stack.
 *
 * Before the seed, and whatever the marker says, the start provisions the Public area as
 * the local owner (DG-126, `ensurePublicArea`): a deployment whose seed finished on an
 * older version reaches the Public root with its fixed children at this start, and its
 * recorded starter folders are adopted into it with their ids. A deployment seeded before
 * the database marker existed (DG-104, before 2026-10-10) recorded nothing: when its file
 * marker is complete and the database has no marker, the start first records one from the
 * three top-level starter folders the local owner owns (`recordLegacyRun`; they gain the
 * reader grant for everyone signed in, which on this single-user stack is the owner), so
 * the area adopts them instead of creating empty fixed children next to them. Idempotent;
 * the seed then finds the fixed children by slot. With `convertCatalog` (the composition's,
 * DG-129) the local owner then turns the catalog files into Public/Catalog documents once.
 */
export async function seedLocalStarterContent({
  store,
  provider,
  root,
  logger = () => {},
  clock = Date.now,
  statePath = null,
  convertCatalog = null,
}) {
  const [owner] = provider.users;
  const file = statePath ? fileCompletionMarker(statePath, clock) : null;
  const settings = {
    store,
    clock,
    tenantId: provider.tenantId,
    directory: provider.principals(),
    administratorEvidence: provider.administratorEvidence,
  };
  const starter = createStarterContentServices({
    ...settings,
    root,
    logger,
  });
  {
    const folders = createFolderServices(settings);
    const session = await provider.signIn(owner.objectId);
    try {
      const actor = await session.actor();
      if (file && (await file.done())) {
        const legacy = await starter.recordLegacyRun({
          actor,
          requestId: `starter-marker-${randomUUID()}`,
        });
        if (legacy)
          logSafely(logger, {
            event: "starter-marker-recorded",
            groups: Object.keys(legacy.folderIds).sort(),
          });
      }
      const area = await folders.ensurePublicArea({
        actor,
        requestId: `public-area-${randomUUID()}`,
      });
      logSafely(logger, {
        event: "public-area-ready",
        created: area.created,
        children: Object.keys(area.children).length,
      });
      // DG-129: today's catalog files become Public/Catalog documents before
      // the starter content refers to them (once; a failure only logs).
      if (convertCatalog) await convertCatalog({ actor });
    } finally {
      await session.signOut().catch(() => {});
    }
  }
  // The same run and database marker as the hosted one-click action: only the
  // folders the marker records are reused (never a folder found by name), so
  // folders seeded by an earlier version keep their current grants.
  return starter.seedAs({
    signIn: () => provider.signIn(owner.objectId),
    requestId: `starter-seed-${randomUUID()}`,
    done: () => (file ? file.done() : Promise.resolve(false)),
    onComplete: async (summary) => {
      await file?.record(summary);
    },
  });
}

/** Plain (not Secure) so a browser that drops Secure cookies on http still keeps it. */
export const AUTO_SIGN_IN_MARKER = "atlas_local_signin";
const PAGE_PATHS = new Set(["/", "/index.html"]);
const LOOPBACK_ALIASES = Object.freeze(["127.0.0.1", "[::1]"]);

const isPageLoad = (req) =>
  (req.method === "GET" || req.method === "HEAD") &&
  PAGE_PATHS.has((req.url ?? "").split("?")[0]);

const markerPresent = (req) =>
  (req.headers.cookie ?? "")
    .split(";")
    .some((part) => part.trim() === `${AUTO_SIGN_IN_MARKER}=1`);

function send(res, status, headers, body = "") {
  res.writeHead(status, { "Cache-Control": "no-store", ...headers });
  res.end(body);
}

function signInFailedPage(origin) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Atlas could not sign you in</title></head>
<body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;line-height:1.5">
<h1>Atlas could not sign you in</h1>
<p>This local Atlas signs you in automatically, but this browser did not keep its sign-in cookie, or sign-in is not available yet.</p>
<p>Safari does not keep secure cookies on http://localhost: open ${origin} in Chrome or Edge. In another browser, wait a minute and reload.</p>
</body></html>
`;
}

/**
 * The local server's request handler around the managed server's own (`managed`).
 * A redirect is decided only for page loads; an ambiguous cookie header or an
 * identity outage leaves the page to the managed server, so nothing loops.
 * Private copies (`POST /api/v1/copies`) are the managed server's own route on
 * every hosted server (DG-109), so this handler adds no copy route of its own.
 */
export function createLocalRequestHandler({ provider, managed, operations }) {
  const origin = new URL(provider.origin);
  const aliases = new Set(LOOPBACK_ALIASES.map((h) => `${h}:${origin.port}`));
  return async (req, res) => {
    try {
      if (await provider.handleRequest(req, res)) return;
      if (operations && (await operations(req, res))) return;
      if (isPageLoad(req)) {
        const host = req.headers.host;
        if (aliases.has(host))
          return send(res, 302, { Location: `${origin.origin}${req.url}` });
        if (host === origin.host) {
          let live = true;
          try {
            live = await provider.hasSession(managedCookies(req).session);
          } catch {
            // Ambiguous cookies or an outage: the managed server answers the page.
          }
          if (!live && markerPresent(req))
            return send(
              res,
              503,
              {
                "Content-Type": "text/html; charset=utf-8",
                "Content-Security-Policy":
                  "default-src 'none'; style-src 'unsafe-inline'",
                "X-Frame-Options": "DENY",
              },
              signInFailedPage(origin.origin),
            );
          if (!live)
            return send(res, 302, {
              Location: "/api/auth/login?returnPath=%2F",
              "Set-Cookie": `${AUTO_SIGN_IN_MARKER}=1; Path=/; Max-Age=60; HttpOnly; SameSite=Lax`,
            });
          // The sign-in worked: drop the marker, so a sign-out right after it starts
          // a fresh automatic sign-in instead of the "could not sign you in" page.
          if (markerPresent(req))
            res.appendHeader(
              "Set-Cookie",
              `${AUTO_SIGN_IN_MARKER}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
            );
        }
      }
      managed(req, res);
    } catch {
      if (res.headersSent) res.destroy();
      else send(res, 500, { "Content-Type": "text/plain" }, "Internal error.");
    }
  };
}

/** Composes the managed services with the local owner and starts listening. */
export async function startLocalServer({
  env = process.env,
  logger = structuredLogger,
} = {}) {
  const config = loadManagedConfig(env);
  const provider = createDevelopmentIdentityProvider({
    env,
    listenHost: config.host,
    origin: env.ATLAS_LOCAL_ORIGIN,
    users: [LOCAL_OWNER],
    automatic: true,
    logger,
  });
  // The store is built here (as the composition would build it) so the fresh-start
  // content seed and the server share one pool; this entry point closes it.
  let store = null;
  const storeInput = config.services.store;
  if (storeInput) {
    try {
      store = createPostgresStore({
        connectionString: storeInput.connectionString,
        ssl:
          storeInput.tls === "disable" ? false : { rejectUnauthorized: true },
        poolMax: storeInput.poolMax,
      });
    } catch (error) {
      logSafely(logger, {
        event: "local-store-invalid",
        code: typeof error?.code === "string" ? error.code : "store-invalid",
      });
      store = null;
    }
  }
  const composed = composeManagedServices({
    services: {
      ...config.services,
      store: null,
      identity: provider.identityInput,
    },
    logger,
    seams: {
      ...(store ? { store } : {}),
      identityProvider: provider,
      administratorEvidence: provider.administratorEvidence,
    },
  });
  const { status } = composed;
  if (
    ["store", "identity", "cursors", "apiKeys"].some(
      (part) => status[part] !== "configured",
    )
  ) {
    await composed.close();
    await store?.close?.();
    throw Object.assign(new Error("The local services did not compose."), {
      code: "local-services-incomplete",
      status,
    });
  }
  // DG-108: the catalog before the content that refers to it; a failure only logs a code.
  await composed.seedCatalog().catch(() => {});
  try {
    await seedLocalStarterContent({
      store,
      provider,
      root: starterContentRoot(),
      logger,
      convertCatalog: composed.convertCatalog,
      // The completion marker lives on a volume; without one the seed runs every start.
      statePath: env.ATLAS_LOCAL_STATE_DIR
        ? join(env.ATLAS_LOCAL_STATE_DIR, "seed-complete.json")
        : null,
    });
  } catch (error) {
    // The app still starts; the next start completes the seed.
    logSafely(logger, {
      event: "starter-seed-failed",
      code: typeof error?.code === "string" ? error.code : "seed-failed",
    });
  }
  let server;
  try {
    server = await createManagedServer({
      config,
      logger,
      dependencies: composed.dependencies,
    });
    const [managed] = server.listeners("request");
    server.removeAllListeners("request");
    server.on(
      "request",
      createLocalRequestHandler({
        provider,
        managed,
        operations: createLocalOperationsRoute({
          dependencies: composed.dependencies,
          origin: provider.origin,
          env,
          logger,
        }),
      }),
    );
    await new Promise((done, fail) => {
      server.once("error", fail);
      server.listen(config.port, config.host, () => {
        server.removeListener("error", fail);
        done();
      });
    });
  } catch (error) {
    await composed.close();
    await store?.close?.();
    throw error;
  }
  server.once("close", () => {
    void composed.close().then(() => store?.close?.());
  });
  logSafely(logger, {
    event: "server-started",
    mode: "local",
    host: config.host,
    port: server.address().port,
  });
  return server;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const server = await startLocalServer();
    let stopping = false;
    const shutdown = () => {
      if (stopping) return;
      stopping = true;
      logSafely(structuredLogger, { event: "server-stopping", mode: "local" });
      void shutdownManagedServer(server).then(() => {
        process.exitCode = 0;
      });
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  } catch (error) {
    logSafely(structuredLogger, {
      event: "server-failed",
      mode: "local",
      code: typeof error?.code === "string" ? error.code : "startup-failed",
      ...(error?.status ? { status: error.status } : {}),
    });
    process.exitCode = 1;
  }
}
