import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

/**
 * What one request cost the database (DG-336): how many statements it sent to
 * PostgreSQL and how long they took. The HTTP server opens one scope per
 * request and writes the numbers to the request's access log line; the store
 * sends every statement through `measureStatement`. Outside a scope (startup,
 * background work) nothing is counted and every reader reports zeros. Numbers
 * only: this module never sees SQL, values or IDs.
 */
const storage = new AsyncLocalStorage();

const report = (scope) => ({
  dbStatements: scope?.statements ?? 0,
  dbMs: Math.round(scope?.ms ?? 0),
});

/** Runs `fn` in a fresh request cost scope with nothing counted. */
export function withRequestCost(fn) {
  return storage.run({ statements: 0, ms: 0 }, fn);
}

/**
 * Runs `send`, one statement's round trip, and adds it to the current scope. A
 * failed statement reached the database too, so it counts. `send` starts
 * synchronously, so the order of parallel statements does not change. Its time
 * is measured from the call, so a statement queued behind another on the same
 * client includes that wait.
 */
export async function measureStatement(send) {
  const scope = storage.getStore();
  if (!scope) return send();
  const start = performance.now();
  try {
    return await send();
  } finally {
    scope.statements++;
    scope.ms += performance.now() - start;
  }
}

/** The current scope's `{dbStatements, dbMs}`, or zeros outside a scope. */
export function requestCost() {
  return report(storage.getStore());
}

/**
 * A reader bound to the current scope, for code that runs in another context
 * later. A response's "finish" event is one: the second of two requests
 * pipelined on one connection finishes in the first one's async context.
 */
export function requestCostReader() {
  const scope = storage.getStore();
  return () => report(scope);
}
