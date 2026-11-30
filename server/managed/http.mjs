import { randomUUID } from "node:crypto";
import { errorChain } from "./error-chain.mjs";
import { REQUEST_ID_PATTERN } from "./request-id.mjs";

// Monaco uses same-origin workers and dynamic styles. No external scripts/connections.
// DG-283: outside link pictures and embedded outside pages load directly in the
// reader's browser, so images and frames also allow any https: origin.
// DG-290 (owner decision 2026-11-06, RS-26 study 7): a story's video scene plays an outside
// https video file, so media also allows any https: origin; frames are unchanged.
const headers = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; media-src 'self' https:; frame-src 'self' https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
  // DG-64: browsers keep to HTTPS for a year. No includeSubDomains or preload:
  // those bind other hosts of the organisation's domain (an owner call).
  "Strict-Transport-Security": "max-age=31536000",
};

export function initializeResponse(req, res) {
  const candidate = req.headers["x-request-id"];
  const requestId =
    typeof candidate === "string" && REQUEST_ID_PATTERN.test(candidate)
      ? candidate
      : randomUUID();
  for (const [name, value] of Object.entries(headers))
    res.setHeader(name, value);
  res.setHeader("X-Request-Id", requestId);
  return requestId;
}

export function json(req, res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

export function failure(
  req,
  res,
  status,
  code,
  error,
  requestId,
  problems,
  rule,
) {
  json(req, res, status, {
    error,
    code,
    requestId,
    ...(problems?.length ? { problems } : {}),
    // DG-343: the named refusal rule (store-errors.mjs REFUSAL_RULES).
    ...(typeof rule === "string" ? { rule } : {}),
  });
}

/** Parser failures have no trusted request headers or target to echo or log. */
export function socketFailure(socket, status, code, error) {
  if (!socket.writable || socket.destroyed) return;
  const requestId = randomUUID();
  const body = JSON.stringify({ error, code, requestId });
  const responseHeaders = {
    ...headers,
    "X-Request-Id": requestId,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    Connection: "close",
  };
  const reason =
    status === 431 ? "Request Header Fields Too Large" : "Bad Request";
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\n${Object.entries(responseHeaders)
      .map(([key, value]) => `${key}: ${value}`)
      .join("\r\n")}\r\n\r\n${body}`,
  );
}

/** Inspect the original target before any URL normalization can discard dot segments. */
export function requestPath(target) {
  if (
    typeof target !== "string" ||
    target.length > 4096 ||
    !target.startsWith("/")
  )
    return null;
  let path;
  try {
    path = decodeURIComponent(target.split("?")[0]);
  } catch {
    return null;
  }
  if (!/^\/[a-zA-Z0-9/_.-]*$/.test(path) || path.includes("//")) return null;
  if (path.split("/").some((part) => part.startsWith("."))) return null;
  return path;
}

export function isNavigation(req, path) {
  const destination = req.headers["sec-fetch-dest"];
  const mode = req.headers["sec-fetch-mode"];
  return (
    !path.includes(".") &&
    /(?:^|,)\s*text\/html(?:\s*;|\s*,|\s*$)/i.test(req.headers.accept ?? "") &&
    (destination === undefined || destination === "document") &&
    (mode === undefined || mode === "navigate")
  );
}

export function logSafely(logger, entry) {
  try {
    logger(entry);
  } catch {
    /* Telemetry cannot change request outcomes. */
  }
}

/**
 * One `request-failed` entry for a 5xx answer to a caught internal failure
 * (DG-61): the response's request ID, route, status and public code, and the
 * sanitized cause chain (`errorChain`), never a message or content. A 4xx
 * logs nothing here.
 */
export function logRequestFailed(
  logger,
  { requestId, route, status, code, error },
) {
  if (!(status >= 500)) return;
  logSafely(logger, {
    event: "request-failed",
    requestId,
    route,
    status,
    code,
    cause: errorChain(error),
  });
}

/**
 * Lets one request wait up to `waitMs` on a slow service while it sends nothing. The server cuts a
 * socket that stays quiet for its idle limit (`idleTimeoutMs`, 15 s, app.mjs), which cut a file
 * import whose conversion ran longer while the server went on and saved the draft (fork report
 * 2026-11-25: the browser saw an error, imported again and got a duplicate). The socket's limit
 * is raised to `waitMs` (the service's own deadline plus room, so the server's `timeout` still
 * cuts a call that hangs) and put back when the response finishes or the request goes, unless
 * something else changed it meanwhile; a keep-alive socket never keeps the longer limit. A limit
 * already longer than `waitMs`, or none, is left as it is.
 */
export function holdForService(req, res, waitMs) {
  const socket = req.socket;
  const previous = socket?.timeout;
  if (
    !socket ||
    typeof socket.setTimeout !== "function" ||
    !Number.isSafeInteger(waitMs) ||
    !(previous > 0) ||
    previous >= waitMs
  )
    return;
  socket.setTimeout(waitMs);
  const restore = () => {
    if (!socket.destroyed && socket.timeout === waitMs)
      socket.setTimeout(previous);
  };
  res.once("finish", restore);
  res.once("close", restore);
}

export const structuredLogger = (entry) => console.log(JSON.stringify(entry));
