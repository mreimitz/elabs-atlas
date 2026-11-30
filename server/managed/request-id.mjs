import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The request ID of the request being answered (DG-81), so that a call to the
 * render or convert service carries it as `X-Request-Id` and one request can
 * be followed across the services' logs. The HTTP server opens one scope per
 * request and records the ID it answered with (`initializeResponse`,
 * http.mjs): the inbound header only when it matched `REQUEST_ID_PATTERN`,
 * otherwise a generated one. A raw inbound header never reaches this scope.
 * Outside a scope (startup, background work) there is no ID and nothing is
 * forwarded.
 */
export const REQUEST_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

const storage = new AsyncLocalStorage();

/** Runs `fn` in a fresh request-ID scope with no ID recorded. */
export function withRequestIdScope(fn) {
  return storage.run({ requestId: null }, fn);
}

/** Records the current request's ID; a value outside the pattern is ignored. */
export function setRequestId(requestId) {
  const scope = storage.getStore();
  if (
    scope &&
    typeof requestId === "string" &&
    REQUEST_ID_PATTERN.test(requestId)
  )
    scope.requestId = requestId;
}

/** The current request's ID, or null outside a request. */
export function currentRequestId() {
  return storage.getStore()?.requestId ?? null;
}

/** `{ "X-Request-Id": id }` inside a request, otherwise no header. */
export function requestIdHeader() {
  const requestId = currentRequestId();
  return requestId ? { "X-Request-Id": requestId } : {};
}
