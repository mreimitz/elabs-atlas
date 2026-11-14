import { StoreError } from "./store-errors.mjs";

/**
 * Principal search bounds (folder services `searchPrincipals`, route
 * GET /api/v1/folders/{folderId}/principals). The raw query is at most
 * `rawQuery` code points; after trimming surrounding whitespace it must
 * have `minQuery`..`maxQuery` code points and no control characters. Pages
 * hold `defaultLimit` principals unless 1..`maxLimit` is asked for.
 */
export const PRINCIPAL_SEARCH = Object.freeze({
  rawQuery: 256,
  minQuery: 2,
  maxQuery: 100,
  defaultLimit: 10,
  maxLimit: 25,
});

/**
 * The trimmed search text of a raw principal query, or `invalid-input`.
 * The service searches with it and transports bind it into their cursors.
 */
export function principalQuery(raw) {
  if (
    typeof raw !== "string" ||
    !raw.isWellFormed() ||
    [...raw].length > PRINCIPAL_SEARCH.rawQuery
  )
    throw new StoreError("invalid-input");
  const query = raw.trim(),
    length = [...query].length;
  if (
    length < PRINCIPAL_SEARCH.minQuery ||
    length > PRINCIPAL_SEARCH.maxQuery ||
    [...query].some((ch) => ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127)
  )
    throw new StoreError("invalid-input");
  return query;
}

/**
 * Load limit of principal search (DG-74, the sharing dialog's people
 * picker). Every search is directory work: Graph requests on the same
 * application token and throttling budget as sign-in eligibility checks, so
 * a flood of searches could slow or refuse sign-ins. Two token buckets
 * bound it:
 *
 * - **Per credential** (`actor.sessionId`: the browser session, or the
 *   personal API key for a key-authenticated actor): `capacity` searches at
 *   once, refilling at `refillPerMinute`.
 * - **Per process**: `totalCapacity`, refilling at `totalRefillPerMinute`,
 *   shared by everyone, so many sessions together cannot flood the
 *   directory either.
 *
 * A search takes one token from both or from neither; a refusal is the
 * service's `capacity-exceeded` (HTTP 429). Only searches that passed the
 * folder manager check reach the limit. State is per process (N instances
 * allow N times the process limit), and at most `maxSessions` credential
 * buckets are kept, least recently used evicted (an evicted bucket starts
 * full). The defaults are capacity defaults pending G-CAPACITY.
 */
export const DEFAULT_PRINCIPAL_SEARCH_LIMIT = Object.freeze({
  capacity: 10,
  refillPerMinute: 30,
  totalCapacity: 60,
  totalRefillPerMinute: 300,
  maxSessions: 10000,
});

const positiveInteger = (value, max) =>
  Number.isSafeInteger(value) && value >= 1 && value <= max;

function bucket(capacity, refillPerMinute, at) {
  return { capacity, perMs: refillPerMinute / 60000, tokens: capacity, at };
}
/** Refills `b` to `now`; a clock that steps back refills nothing. */
function refill(b, now) {
  b.tokens = Math.min(b.capacity, b.tokens + Math.max(0, now - b.at) * b.perMs);
  b.at = Math.max(b.at, now);
  return b;
}

export function createPrincipalSearchLimit(options = {}, clock = Date.now) {
  const settings = { ...DEFAULT_PRINCIPAL_SEARCH_LIMIT, ...options };
  if (
    Object.keys(settings).some(
      (key) => !Object.hasOwn(DEFAULT_PRINCIPAL_SEARCH_LIMIT, key),
    ) ||
    !positiveInteger(settings.capacity, 1000) ||
    !positiveInteger(settings.refillPerMinute, 60000) ||
    !positiveInteger(settings.totalCapacity, 100000) ||
    !positiveInteger(settings.totalRefillPerMinute, 600000) ||
    !positiveInteger(settings.maxSessions, 1000000) ||
    typeof clock !== "function"
  )
    throw new Error("Invalid principal search limit.");
  const sessions = new Map(),
    total = bucket(
      settings.totalCapacity,
      settings.totalRefillPerMinute,
      clock(),
    );
  return Object.freeze({
    /** Takes one search for `key`; false (taking nothing) when over a limit. */
    take(key) {
      if (typeof key !== "string" || !key.length || key.length > 128)
        return false;
      const now = clock();
      const own = refill(
        sessions.get(key) ??
          bucket(settings.capacity, settings.refillPerMinute, now),
        now,
      );
      // Map order is insertion order: re-inserting marks the key most recent.
      sessions.delete(key);
      sessions.set(key, own);
      while (sessions.size > settings.maxSessions)
        sessions.delete(sessions.keys().next().value);
      refill(total, now);
      if (own.tokens < 1 || total.tokens < 1) return false;
      own.tokens -= 1;
      total.tokens -= 1;
      return true;
    },
  });
}
