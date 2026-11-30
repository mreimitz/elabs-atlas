import { failure, json, logSafely } from "./http.mjs";

/**
 * DG-403 (contract E2): the external scheduler trigger,
 * `POST /internal/jobs/run-due`. A platform schedule (a scheduled container
 * job, Vercel cron) calls it with `Authorization: Bearer <ATLAS_SCHEDULER_TOKEN>`
 * and no body; it runs the scheduler's `runDue` and answers 200
 * `{ ran, failed }` (job names). Mounted by app.mjs (owner 2026-11-30) as
 * contract operation `runDueJobs`, which the owner excluded from MCP
 * (`x-managed-mcp.exclusions`, family `scheduler-trigger`).
 *
 * It is outside `/api` and never a browser route: any request carrying a
 * Cookie header is refused before the token is read, so a session cannot
 * reach it, and the token is the only credential. Refusals, in order:
 *
 * - 404 `not-found`: the scheduler is not `external` (no such route);
 * - 405 `method-not-allowed` (`Allow: POST`); 400 `body-not-supported`;
 * - 403 `cookie-refused`: a Cookie header is present;
 * - 503 `scheduler-unavailable`, not retryable: `external` without a usable
 *   token setting;
 * - 401 `job-token-invalid` (`WWW-Authenticate: Bearer`): the token is
 *   missing, malformed or wrong;
 * - 503 `scheduler-unavailable` with `Retry-After: 60`: the job ledger could
 *   not be read; nothing ran.
 *
 * The log names the route outcome and counts, never the token.
 */
export const RUN_DUE_PATH = "/internal/jobs/run-due";
/**
 * The contract's authorization action of `runDueJobs`
 * (`x-authorization-actions`): decided here by the job token, never by
 * policy, and so outside `POLICY_ACTIONS` and Session capabilities, as the
 * API key action is.
 */
export const SCHEDULER_ACTIONS = Object.freeze(["scheduler.run-due"]);

// The scheme is case-insensitive (RFC 9110); the token is not.
const BEARER = /^Bearer ([\x21-\x7e]{1,1024})$/i;

export async function runDueRoute({
  req,
  res,
  requestId,
  dependencies,
  logger,
}) {
  const scheduler = dependencies?.scheduler;
  const fail = (status, code, message) =>
    failure(req, res, status, code, message, requestId);
  if (!scheduler || scheduler.adapter !== "external")
    return fail(404, "not-found", "Resource was not found.");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return fail(405, "method-not-allowed", "Method is not allowed.");
  }
  const length = req.headers["content-length"];
  if (
    req.headers["transfer-encoding"] ||
    (length !== undefined && Number(length) > 0)
  )
    return fail(
      400,
      "body-not-supported",
      "This endpoint does not accept a request body.",
    );
  if (req.headers.cookie !== undefined)
    return fail(
      403,
      "cookie-refused",
      "This endpoint does not accept browser sessions.",
    );
  if (scheduler.status !== "configured")
    return fail(
      503,
      "scheduler-unavailable",
      "The external scheduler is not configured.",
    );
  const presented = BEARER.exec(req.headers.authorization ?? "")?.[1];
  if (!presented || !scheduler.acceptsToken(presented)) {
    res.setHeader("WWW-Authenticate", "Bearer");
    return fail(401, "job-token-invalid", "A valid job token is required.");
  }
  let result;
  try {
    result = await scheduler.runDue();
  } catch {
    res.setHeader("Retry-After", "60");
    return fail(
      503,
      "scheduler-unavailable",
      "The daily jobs could not be run now.",
    );
  }
  logSafely(logger ?? (() => {}), {
    event: "run-due",
    ran: result.ran.length,
    failed: result.failed.length,
  });
  return json(req, res, 200, { ran: result.ran, failed: result.failed });
}
