import {
  failure,
  initializeResponse,
  json,
  logSafely,
} from "../../server/managed/http.mjs";
import { adminError } from "../../server/managed/routes/admin.mjs";
import {
  readJsonBody,
  requireJsonContentType,
} from "../../server/managed/routes/body.mjs";
import {
  clearedSessionCookies,
  managedCookies,
  publicError,
  singleHeader,
  TransportError,
} from "../../server/managed/routes/transport.mjs";

export const OPERATIONS_PREFIX = "/api/v1/local-operations";
const routes = new Map([
  [`GET ${OPERATIONS_PREFIX}`, "/v1/status"],
  [`PUT ${OPERATIONS_PREFIX}/updates`, "/v1/updates"],
  [`POST ${OPERATIONS_PREFIX}/updates/check`, "/v1/updates/check"],
  [`POST ${OPERATIONS_PREFIX}/updates/install`, "/v1/updates/install"],
  [`PUT ${OPERATIONS_PREFIX}/backup`, "/v1/backup"],
  [`POST ${OPERATIONS_PREFIX}/backup/check`, "/v1/backup/check"],
  [`POST ${OPERATIONS_PREFIX}/backup/run`, "/v1/backup/run"],
]);
const unavailable = () =>
  new TransportError(
    503,
    "service-unavailable",
    "Local update and backup services are unavailable.",
  );
const invalid = () =>
  new TransportError(400, "invalid-request", "Invalid request.");
const notFound = () => new TransportError(404, "not-found", "Not found.");

/** Administrator/CSRF boundary. Only the local Docker entry point mounts this proxy.
 * Neither user input nor a release can choose a proxy destination or an operation.
 * The app knows only the internal transport token, never the stored GitHub tokens,
 * encryption key, backup database password, or Docker socket.
 */
export function createLocalOperationsRoute({
  dependencies,
  origin,
  env = process.env,
  logger,
  fetchImpl = fetch,
}) {
  const host = new URL(origin).host;
  const base = env.ATLAS_OPERATIONS_URL;
  const token = env.ATLAS_OPERATIONS_TOKEN;
  if (base !== undefined && base !== "http://operations:8091")
    throw new Error("Invalid local operations address.");
  let pending = 0;
  return async (req, res) => {
    if (!(
      req.url === OPERATIONS_PREFIX ||
      req.url?.startsWith(`${OPERATIONS_PREFIX}/`) ||
      req.url?.startsWith(`${OPERATIONS_PREFIX}?`)
    ))
      return false;
    const requestId = initializeResponse(req, res);
    const started = performance.now();
    let counted = false;
    try {
      if (singleHeader(req, "host") !== host) throw invalid();
      const sessionToken = managedCookies(req).session;
      if (!sessionToken)
        throw new TransportError(
          401,
          "authentication-required",
          "Authentication is required.",
        );
      const { identity, admin } = dependencies;
      if (!identity?.authenticate || !identity?.assertUnsafe || !admin?.gate)
        throw unavailable();
      const unsafe = req.method !== "GET";
      if (unsafe)
        await identity.assertUnsafe({
          sessionToken,
          origin: singleHeader(req, "origin"),
          csrfToken: singleHeader(req, "x-csrf-token"),
        });
      const actor = await identity.authenticate({ sessionToken });
      await admin.gate({ actor });
      const target = routes.get(`${req.method} ${req.url}`);
      if (!target) throw notFound();
      if (
        !base ||
        typeof token !== "string" ||
        !/^[A-Za-z0-9_-]{43,128}$/.test(token)
      )
        throw unavailable();
      if (pending >= 8)
        throw new TransportError(
          429,
          "capacity-exceeded",
          "Atlas is busy. Try again shortly.",
        );
      pending++;
      counted = true;
      let body;
      if (unsafe) {
        if (
          singleHeader(req, "if-match") !== undefined ||
          singleHeader(req, "idempotency-key") !== undefined
        )
          throw invalid();
        requireJsonContentType(req);
        body = JSON.stringify(await readJsonBody(req, 8192));
      } else if (
        req.headers["transfer-encoding"] ||
        (req.headers["content-length"] && req.headers["content-length"] !== "0")
      )
        throw invalid();
      const response = await fetchImpl(`${base}${target}`, {
        method: req.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(unsafe ? { "Content-Type": "application/json" } : {}),
        },
        ...(unsafe ? { body } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      // A bounded internal reply; never stream arbitrary worker bytes to a browser.
      const reader = response.body?.getReader();
      if (!reader) throw unavailable();
      const chunks = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 32768) {
            await reader.cancel();
            throw unavailable();
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      let payload;
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        throw unavailable();
      }
      if (!response.ok) {
        const status = [400, 404, 409, 422, 429, 503].includes(response.status)
          ? response.status
          : 503;
        const code =
          typeof payload?.code === "string" &&
          /^[a-z][a-z0-9-]{0,63}$/.test(payload.code)
            ? payload.code
            : "service-unavailable";
        throw new TransportError(
          status,
          code,
          "Atlas could not complete this operation. Check the settings and try again.",
        );
      }
      if (![200, 202].includes(response.status) || !validStatus(payload))
        throw unavailable();
      json(req, res, response.status, payload);
    } catch (error) {
      const mapped = publicError(adminError(error));
      if (mapped.status === 401)
        res.setHeader("Set-Cookie", clearedSessionCookies());
      if (mapped.status === 413) res.setHeader("Connection", "close");
      if (res.headersSent) res.destroy();
      else
        failure(
          req,
          res,
          mapped.status,
          mapped.code,
          mapped.message,
          requestId,
        );
    } finally {
      if (counted) pending--;
      if (logger)
        logSafely(logger, {
          event: "local-operation-request",
          requestId,
          method: req.method,
          status: res.statusCode,
          durationMs: Math.round(performance.now() - started),
        });
    }
    return true;
  };
}

const plain = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value, names) =>
  plain(value) &&
  Object.keys(value).length === names.length &&
  names.every((name) => Object.hasOwn(value, name));
const text = (value) => typeof value === "string" && value.length <= 2048;
const nullable = (value) => value === null || text(value);
/** Reject extra properties so a worker regression cannot return a stored secret. */
export function validStatus(value) {
  if (!keys(value, ["updates", "backup"])) return false;
  const u = value.updates,
    b = value.backup;
  return (
    keys(u, [
      "repository",
      "tokenConfigured",
      "automaticChecks",
      "currentVersion",
      "availableVersion",
      "releaseUrl",
      "checkedAt",
      "state",
      "stage",
      "error",
    ]) &&
    text(u.repository) &&
    typeof u.tokenConfigured === "boolean" &&
    u.automaticChecks === true &&
    text(u.currentVersion) &&
    [u.availableVersion, u.releaseUrl, u.checkedAt, u.stage, u.error].every(
      nullable,
    ) &&
    ["idle", "checking", "installing", "succeeded", "failed"].includes(
      u.state,
    ) &&
    keys(b, [
      "repository",
      "branch",
      "tokenConfigured",
      "enabled",
      "lastRunAt",
      "lastCommit",
      "state",
      "error",
    ]) &&
    text(b.repository) &&
    text(b.branch) &&
    typeof b.tokenConfigured === "boolean" &&
    typeof b.enabled === "boolean" &&
    [b.lastRunAt, b.lastCommit, b.error].every(nullable) &&
    ["idle", "running", "succeeded", "failed"].includes(b.state)
  );
}
