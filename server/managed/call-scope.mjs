import { AsyncLocalStorage } from "node:async_hooks";

/**
 * DG-332: the scope of one hosted MCP read call (mcp/protocol.mjs callTool),
 * carried through the call's asynchronous work like the request's cost
 * (request-cost.mjs) and acting person (acting-person.mjs).
 *
 * - `signal` aborts when the call's answer timed out: the store then refuses
 *   every further statement of the call's read transactions
 *   (`transaction-closed`), so the abandoned work stops sending statements,
 *   settles, and frees the request's limiter slots. A statement already
 *   running finishes (bounded by the pool's statement timeout). Write
 *   transactions are never cut: a write that started still commits or rolls
 *   back as one.
 * - While the scope is open, the store lets the call's sequential read
 *   transactions share one database transaction (postgres.mjs), so the
 *   call's validate, layout, flatten and catalog phases read once.
 *   `onEnd(fn)` registers the store's cleanup; `end()` runs it when the call's
 *   work has settled. After `end()` nothing is shared any more.
 *
 * Nothing in the scope crosses calls: every call opens its own.
 */
const storage = new AsyncLocalStorage();

export function openCallScope() {
  const controller = new AbortController();
  const endings = [];
  let ended = false;
  const runEndings = () => {
    for (const fn of endings.splice(0))
      try {
        fn();
      } catch {
        // Cleanup failures are the store's to log; the call still ends.
      }
  };
  const scope = Object.freeze({
    signal: controller.signal,
    get ended() {
      return ended;
    },
    /** Shared reads are allowed while the call runs and was not aborted. */
    get shares() {
      return !ended && !controller.signal.aborted;
    },
    onEnd(fn) {
      if (ended) fn();
      else endings.push(fn);
    },
    abort() {
      if (controller.signal.aborted) return;
      controller.abort();
      runEndings();
    },
    end() {
      if (ended) return;
      ended = true;
      runEndings();
    },
    run(fn) {
      return storage.run(scope, fn);
    },
  });
  return scope;
}

/** The call scope of the running work, or undefined outside a call. */
export function currentCallScope() {
  return storage.getStore();
}

/** Runs `fn` outside any call scope (work that must outlive the call). */
export function outsideCallScope(fn) {
  return storage.exit(fn);
}
