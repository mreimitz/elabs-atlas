import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import { withActingScope } from "./acting-person.mjs";
import { setRequestId, withRequestIdScope } from "./request-id.mjs";
import { requestCostReader, withRequestCost } from "./request-cost.mjs";
import { loadManagedConfig } from "./config.mjs";
import { loadAssets, serveAsset, isPrivatePath } from "./assets.mjs";
import { currentOrganization } from "./organization.mjs";
import { withOrganizationMeta } from "./organization-meta.mjs";
import {
  failure,
  initializeResponse,
  isNavigation,
  json,
  logRequestFailed,
  logSafely,
  requestPath,
  socketFailure,
  structuredLogger,
} from "./http.mjs";
import { servicesReady } from "./readiness.mjs";
import { admitRenderGrant } from "./render-grant.mjs";
import { isMcpPath, managedRoute, mcpRoute } from "./routes/index.mjs";
import { serveCatalogImage } from "./routes/catalog.mjs";
import { mcpStatus, mcpTooLarge } from "./routes/mcp.mjs";
import { publicError } from "./routes/transport.mjs";
import { RUN_DUE_PATH, runDueRoute } from "./scheduler-trigger.mjs";
import { SETUP_PATH_PREFIX, setupCallback, setupRoute } from "./setup.mjs";
import { signInSettingsCallback } from "./sign-in-settings.mjs";

const lifecycle = new WeakMap();
const maxBodyBytes = 65536;
const UNAVAILABLE = Object.freeze({
  status: 503,
  code: "service-unavailable",
  message: "Managed services are unavailable.",
});

/**
 * Returns a real Node HTTP server. Adapters prove readiness and back only the
 * reviewed session/authentication routes and the mounted `/api/v1` slices;
 * every other /api path stays 401. `/mcp` is the hosted MCP endpoint
 * (routes/mcp.mjs, bearer API keys only, behind the ATLAS_MCP_ENABLED
 * operator switch): exactly `/mcp`, every other path under it 404.
 */
export async function createManagedServer({
  config = loadManagedConfig(),
  dependencies = {},
  logger = structuredLogger,
  probeTimeoutMs = 1000,
  maxRequestsPerConnection = 100,
  // How long a socket may stay quiet before it is cut; a route waiting on a slow service
  // raises it for its own request (`holdForService`, http.mjs). Tests shrink it.
  idleTimeoutMs = 15000,
} = {}) {
  if (!Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs < 1)
    throw new Error("Invalid idle timeout.");
  if (
    !Number.isInteger(maxRequestsPerConnection) ||
    maxRequestsPerConnection < 1 ||
    maxRequestsPerConnection > 10000
  )
    throw new Error("Invalid connection request limit.");
  const assets = await loadAssets(config.distDir);
  const state = { stopping: false, shutdown: null };
  const requestCounts = new WeakMap();
  // Each request runs in its own acting-person scope (acting-person.mjs) and
  // its own database cost scope (request-cost.mjs).
  const server = createServer({ maxHeaderSize: 16384 }, (req, res) =>
    withActingScope(() =>
      withRequestIdScope(() => withRequestCost(() => handleRequest(req, res))),
    ),
  );
  async function handleRequest(req, res) {
    const requestId = initializeResponse(req, res);
    // DG-81: the validated or generated ID, never the raw header, goes on to
    // the render and convert services.
    setRequestId(requestId);
    const start = performance.now();
    const readCost = requestCostReader();
    let route = "invalid";
    res.on("finish", () =>
      logSafely(logger, {
        event: "request-complete",
        requestId,
        route,
        method: [
          "GET",
          "HEAD",
          "POST",
          "PUT",
          "PATCH",
          "DELETE",
          "OPTIONS",
        ].includes(req.method)
          ? req.method
          : "OTHER",
        status: res.statusCode,
        durationMs: Math.round(performance.now() - start),
        ...readCost(),
      }),
    );
    const fail = (status, code, message, problems, rule, brandRefusal) =>
      failure(
        req,
        res,
        status,
        code,
        message,
        requestId,
        problems,
        rule,
        brandRefusal,
      );
    // A caught internal failure: answered like `publicError` says, and a 5xx
    // also names its cause in one `request-failed` entry (DG-61).
    const failWith = (error, mapped = publicError(error)) => {
      logRequestFailed(logger, {
        requestId,
        route,
        status: mapped.status,
        code: mapped.code,
        error,
      });
      return fail(
        mapped.status,
        mapped.code,
        mapped.message,
        mapped.problems,
        mapped.rule,
        mapped.brandRefusal,
      );
    };
    try {
      const count = (requestCounts.get(req.socket) ?? 0) + 1;
      requestCounts.set(req.socket, count);
      if (count > maxRequestsPerConnection) {
        route = "connection-limit";
        res.setHeader("Connection", "close");
        return fail(
          503,
          "connection-request-limit",
          "Connection request limit was reached.",
        );
      }
      const path = requestPath(req.url);
      if (path === null)
        return fail(400, "invalid-request", "Invalid request target.");
      // A request body is never read on a refused or grant request: close the
      // connection so an unread body cannot be taken as the next request.
      const length = req.headers["content-length"];
      const hasBody =
        req.headers["transfer-encoding"] ||
        (length !== undefined && Number(length) > 0);
      if (hasBody) res.setHeader("Connection", "close");
      // DG-403 (contract E2, owner 2026-11-30): the external scheduler's
      // trigger, outside /api, for a platform's timer only. Its bearer job
      // token is the one credential: a Cookie header is refused before the
      // token is read, so a session never reaches it, and it answers 404
      // unless the scheduler is `external`. Excluded from MCP by the owner
      // (x-managed-mcp.exclusions). Matched before any render grant, which
      // it never reads.
      if (path === RUN_DUE_PATH) {
        route = "run-due";
        return await runDueRoute({ req, res, requestId, dependencies, logger });
      }
      // DG-401: the setup wizard on an empty database. Every refusal is one
      // uniform 404 (owner 2026-11-30); its own one-time token and setup
      // session, never a person's session, a render grant or an API key.
      // Excluded from MCP by the owner (x-managed-mcp.exclusions).
      if (path.startsWith(SETUP_PATH_PREFIX)) {
        route = "setup";
        return await setupRoute({
          req,
          res,
          path,
          requestId,
          dependencies,
          logger,
        });
      }
      // DG-401 slice B: a setup test sign-in returns to the address a real
      // sign-in uses. Only a callback whose probe cookie and state match the
      // one pending test is the wizard's; every other one goes on to
      // identity unchanged.
      if (
        await setupCallback({
          req,
          res,
          path,
          requestId,
          dependencies,
          logger,
        })
      ) {
        route = "setup-callback";
        return;
      }
      // DG-399 D7a: an administrator's test sign-in returns to the address
      // a real single sign-on uses; only one with the binding cookie (and,
      // for a GET, the pending test's state) is the test's.
      if (
        await signInSettingsCallback({
          req,
          res,
          path,
          requestId,
          dependencies,
          logger,
        })
      ) {
        route = "sign-in-settings-callback";
        return;
      }
      // DG-226: a render grant request runs as its requester, scoped to the
      // grant's reads (render-grant.mjs), or is refused here.
      const grant = await admitRenderGrant({
        req,
        res,
        path,
        dependencies,
        logger,
        requestId,
      });
      if (grant?.refusal) {
        route = "render-grant";
        const { status, code, message } = grant.refusal;
        return fail(status, code, message);
      }
      const routeDependencies = grant?.dependencies ?? dependencies;
      if (isMcpPath(path)) {
        // Hosted MCP (DG-82): outside /api, bearer API keys only, never
        // cookies. The route answers with JSON-RPC bodies; only POST may
        // carry the endpoint's larger body, counted again while streaming.
        route = "mcp";
        const mcp = mcpRoute(req.url, req.method);
        if (!mcp) return fail(404, "not-found", "Resource was not found.");
        if (
          length !== undefined &&
          Number(length) > (mcp.maxBodyBytes ?? maxBodyBytes)
        )
          return mcpTooLarge({ req, res, requestId });
        try {
          await mcp.handler({ req, res, requestId, dependencies, logger });
        } catch (error) {
          if (res.headersSent) return res.destroy();
          return failWith(error, UNAVAILABLE);
        }
        return;
      }
      // Only a mounted write route may raise the body limit; it then streams
      // and re-counts the body itself (chunked bodies have no length).
      const bodyLimit =
        (path.startsWith("/api/") &&
          managedRoute(path, req.method)?.maxBodyBytes) ||
        maxBodyBytes;
      if (length !== undefined && Number(length) > bodyLimit) {
        return fail(413, "request-too-large", "Request body is too large.");
      }
      const readable = req.method === "GET" || req.method === "HEAD";
      const lower = path.toLowerCase();
      if (lower === "/api" || lower.startsWith("/api/")) {
        route = "api";
        if (path === "/api/version" && readable && !hasBody) {
          route = "version";
          return json(req, res, 200, {
            version: 1,
            mode: "managed",
            releaseVersion: config.releaseVersion,
            releaseCommit: config.releaseCommit,
            // DG-389: the semantic version, the build (date name) and the commit;
            // a configuration that names none answers nulls, never a missing member.
            release: {
              version: config.release?.version ?? null,
              build: config.release?.build ?? null,
              commit: config.release?.commit ?? null,
            },
            // DG-522: an edition image's own id and version beside the Atlas
            // release; Atlas's own image answers nulls, never a missing member.
            edition: {
              name: config.edition?.name ?? null,
              version: config.edition?.version ?? null,
            },
          });
        }
        // Contract D1 `routes` (DG-397): an identity adapter's own paths,
        // `/api/identity/<kind>/`, answered by the adapter alone. The
        // dependency is read only for a path under `/api/identity/` (every
        // adapter prefix is one, contract.mjs), so no other route consults it.
        const identityRoutes = path.startsWith("/api/identity/")
          ? routeDependencies.identityRoutes
          : undefined;
        if (identityRoutes && path.startsWith(identityRoutes.prefix)) {
          route = "identity-adapter";
          try {
            await identityRoutes.handle({ req, res, requestId, logger });
          } catch (error) {
            if (res.headersSent) return res.destroy();
            return failWith(error, UNAVAILABLE);
          }
          return;
        }
        const managed = managedRoute(path, req.method);
        if (managed) {
          route = managed.name;
          if (hasBody && !managed.maxBodyBytes)
            return fail(
              400,
              "body-not-supported",
              "This endpoint does not accept a request body.",
            );
          try {
            await managed.handler({
              req,
              res,
              requestId,
              dependencies: routeDependencies,
              logger,
            });
          } catch (error) {
            if (res.headersSent) return res.destroy();
            return failWith(error);
          }
          return;
        }
        // The Docker Desktop wrapper owns this namespace. Azure has no local
        // operations service; an explicit absence lets Settings explain that.
        if (
          path === "/api/v1/local-operations" ||
          path.startsWith("/api/v1/local-operations/")
        )
          return fail(
            404,
            "not-found",
            "Local operations are not available on this deployment.",
          );
        return fail(
          401,
          "authentication-required",
          "Authentication is required.",
        );
      }
      if (hasBody)
        return fail(
          400,
          "body-not-supported",
          "This endpoint does not accept a request body.",
        );
      if (!readable) {
        res.setHeader("Allow", "GET, HEAD");
        return fail(405, "method-not-allowed", "Method is not allowed.");
      }
      if (path === "/health/live") {
        route = "health-live";
        return json(req, res, 200, { status: "live", mode: "managed" });
      }
      if (path === "/health/ready") {
        route = "health-ready";
        if (
          state.stopping ||
          !(await servicesReady(dependencies, probeTimeoutMs)) ||
          state.stopping
        )
          return fail(
            503,
            "service-unavailable",
            "Managed services are unavailable.",
          );
        // `mcp` is the operator switch's effect, never a reason or value.
        return json(req, res, 200, {
          status: "ready",
          mode: "managed",
          mcp: mcpStatus(dependencies),
        });
      }
      // DG-108: uploaded catalog images are database content, not static assets.
      if (path.startsWith("/icons/custom/") && path.indexOf("/", 14) < 0) {
        route = "catalog-image";
        if (state.stopping)
          return fail(
            503,
            "service-unavailable",
            "Managed services are unavailable.",
          );
        try {
          await serveCatalogImage({
            req,
            res,
            file: path.slice(14),
            dependencies: routeDependencies,
          });
        } catch (error) {
          if (res.headersSent) return res.destroy();
          return failWith(error);
        }
        return;
      }
      route = "static";
      if (state.stopping)
        return fail(
          503,
          "service-unavailable",
          "Managed services are unavailable.",
        );
      if (
        lower === "/health" ||
        lower.startsWith("/health/") ||
        isPrivatePath(path)
      )
        return fail(404, "not-found", "Resource was not found.");
      const asset =
        assets.get(path === "/" ? "/index.html" : path) ??
        (isNavigation(req, path) &&
        !path.startsWith("/assets/") &&
        !path.startsWith("/icons/")
          ? assets.get("/index.html")
          : undefined);
      // DG-401 slice C2: the entry page names the organization in effect.
      const entry = asset === assets.get("/index.html");
      if (
        !asset ||
        !(await serveAsset(
          req,
          res,
          asset,
          entry
            ? (html) => withOrganizationMeta(html, currentOrganization())
            : null,
        ))
      )
        return fail(404, "not-found", "Resource was not found.");
    } catch (error) {
      if (res.headersSent) res.destroy();
      else failWith(error, UNAVAILABLE);
    }
  }
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  // Native dropRequest unconditionally writes a bare 503. Own this bound above so
  // queued responses retain HTTP ordering, headers, correlation, and JSON errors.
  server.maxRequestsPerSocket = 0;
  server.maxHeadersCount = 100;
  server.setTimeout(idleTimeoutMs, (socket) => socket.destroy());
  server.on("clientError", (error, socket) => {
    const oversized = error.code === "HPE_HEADER_OVERFLOW";
    socketFailure(
      socket,
      oversized ? 431 : 400,
      oversized ? "request-too-large" : "invalid-request",
      oversized ? "Request headers are too large." : "Invalid HTTP request.",
    );
  });
  server.on("connect", (_req, socket) =>
    socketFailure(
      socket,
      400,
      "invalid-request",
      "HTTP tunneling is not supported.",
    ),
  );
  server.on("upgrade", (_req, socket) =>
    socketFailure(
      socket,
      400,
      "invalid-request",
      "HTTP upgrade is not supported.",
    ),
  );
  lifecycle.set(server, state);
  return server;
}

/** Refuse readiness immediately, finish active responses, and bound the drain period. */
export function shutdownManagedServer(server, { graceMs = 10000 } = {}) {
  const state = lifecycle.get(server);
  if (!state) throw new Error("Unknown managed server.");
  if (state.shutdown) return state.shutdown;
  state.stopping = true;
  state.shutdown = new Promise((resolve) => {
    const timer = setTimeout(() => server.closeAllConnections(), graceMs);
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
    server.closeIdleConnections();
  });
  return state.shutdown;
}
