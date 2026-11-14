/**
 * Load limits of the hosted MCP endpoint (DG-82). All state is per process:
 * N server instances allow N times these limits (docs/managed-mcp.md,
 * Limits), which is why an ingress rate limit is an enabling gate. The
 * defaults are capacity defaults pending G-CAPACITY.
 *
 * - **Per credential**: a token bucket per credential (the SHA-256 digest
 *   of a bearer secret, never the secret) of `capacity` tokens, refilling at
 *   `refillPerMinute`. A request pays one token when it arrives (`check` or
 *   `admit`) and the rest of its cost (`charge`) once its body is read: a
 *   heavy tool and a large body cost more (protocol.mjs, `cost`). A request
 *   never costs more than `capacity`, so a full bucket always affords one.
 *   At most `maxInFlight` requests of one credential are in progress at
 *   once, from the token check until its response is written (the caller
 *   holds the slot and calls its `release`).
 * - **Per person** (all of one person's keys together, at most five):
 *   after authentication a request also takes one of the person's
 *   `maxInFlightPerPerson` request slots and one token of the person's
 *   bucket (`personCapacity`, refilling at `personRefillPerMinute`); the
 *   rest of its cost is charged to both buckets at once. More keys never
 *   multiply a person's budget.
 * - **Per process**: at most `maxInFlightTotal` authenticated requests in
 *   progress at once. A request takes its process slot only after its
 *   person's slot, so a person at their share is refused (429
 *   `person-in-flight`) without touching the process count, and no one
 *   holds more than `maxInFlightPerPerson` process slots however many keys
 *   or clients they run. The default leaves room for eight people at their
 *   share, so two busy key holders cannot starve a third. Requests beyond
 *   the database pool wait for a connection like browser requests do
 *   (the pool's connect timeout); whether MCP needs a reserved share of
 *   the pool is part of G-CAPACITY.
 * - At most `maxAuthenticating` authentications at once, process-wide, of
 *   credentials without a bucket (first seen, or not valid at all), so a
 *   flood of made-up secrets holds at most that many store lookups while
 *   known credentials keep their own budget.
 *
 * A credential's bucket is created only after it authenticated once, so a
 * flood of invalid secrets allocates nothing here; an existing bucket is
 * charged before authentication, so an over-limit credential is refused
 * without a database round trip. At most `maxKeys` buckets of each kind are
 * kept and the least recently used one is evicted; an evicted bucket starts
 * full again.
 */

const positiveInteger = (value, max) =>
  Number.isSafeInteger(value) && value >= 1 && value <= max;

export const DEFAULT_RATE_LIMIT = Object.freeze({
  capacity: 60,
  refillPerMinute: 120,
  maxKeys: 10000,
  maxInFlight: 4,
  maxAuthenticating: 4,
  personCapacity: 120,
  personRefillPerMinute: 240,
  maxInFlightPerPerson: 4,
  maxInFlightTotal: 32,
});

/** Retry-After of a refusal that waits for a slot, not for tokens. */
export const SLOT_RETRY_SECONDS = 1;

const KEY = /^[a-f0-9]{64}$/;
const PERSON = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One-shot release; calling it again does nothing. */
function once(release) {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    release();
  };
}

/** Token buckets of one kind, least recently used evicted beyond `max`. */
function bucketSet({ capacity, refillPerMinute, max, now }) {
  const perMs = refillPerMinute / 60000;
  const buckets = new Map();
  /** The bucket of `key`, refilled to `now` and marked most recent. */
  function current(key) {
    const at = now();
    const bucket = buckets.get(key) ?? { tokens: capacity, updatedAt: at };
    // A clock that steps back refills nothing and never charges twice.
    bucket.tokens = Math.min(
      capacity,
      bucket.tokens + Math.max(0, at - bucket.updatedAt) * perMs,
    );
    bucket.updatedAt = Math.max(bucket.updatedAt, at);
    // Map order is insertion order: re-inserting marks the key most recent.
    buckets.delete(key);
    buckets.set(key, bucket);
    while (buckets.size > max) buckets.delete(buckets.keys().next().value);
    return bucket;
  }
  const short = (bucket, tokens) =>
    Math.max(1, Math.ceil((tokens - bucket.tokens) / perMs / 1000));
  return Object.freeze({
    capacity,
    has: (key) => buckets.has(key),
    size: () => buckets.size,
    /**
     * Whether `tokens` are there now: `{allowed: true, spend}` (spend takes
     * them) or `{allowed: false, retryAfterSeconds}`; takes nothing.
     */
    reserve(key, tokens) {
      const bucket = current(key);
      if (bucket.tokens >= tokens)
        return {
          allowed: true,
          spend: () => {
            bucket.tokens -= tokens;
          },
        };
      return { allowed: false, retryAfterSeconds: short(bucket, tokens) };
    },
  });
}

/** In-flight request counters of one kind; a key leaves the map at zero. */
function slotSet(max) {
  const counts = new Map();
  return Object.freeze({
    busy: (key) => (counts.get(key) ?? 0) >= max,
    count: (key) => counts.get(key) ?? 0,
    enter(key) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return once(() => {
        const left = counts.get(key) - 1;
        if (left > 0) counts.set(key, left);
        else counts.delete(key);
      });
    },
  });
}

export function createRateLimiter({
  capacity = DEFAULT_RATE_LIMIT.capacity,
  refillPerMinute = DEFAULT_RATE_LIMIT.refillPerMinute,
  maxKeys = DEFAULT_RATE_LIMIT.maxKeys,
  maxInFlight = DEFAULT_RATE_LIMIT.maxInFlight,
  maxAuthenticating = DEFAULT_RATE_LIMIT.maxAuthenticating,
  personCapacity = DEFAULT_RATE_LIMIT.personCapacity,
  personRefillPerMinute = DEFAULT_RATE_LIMIT.personRefillPerMinute,
  maxInFlightPerPerson = DEFAULT_RATE_LIMIT.maxInFlightPerPerson,
  maxInFlightTotal = DEFAULT_RATE_LIMIT.maxInFlightTotal,
  clock = Date.now,
} = {}) {
  if (
    !positiveInteger(capacity, 100000) ||
    !positiveInteger(refillPerMinute, 1000000) ||
    !positiveInteger(maxKeys, 1000000) ||
    !positiveInteger(maxInFlight, 1000) ||
    !positiveInteger(maxAuthenticating, 1000) ||
    !positiveInteger(personCapacity, 100000) ||
    !positiveInteger(personRefillPerMinute, 1000000) ||
    !positiveInteger(maxInFlightPerPerson, 1000) ||
    !positiveInteger(maxInFlightTotal, 10000) ||
    typeof clock !== "function"
  )
    throw new Error("Invalid MCP rate limit configuration.");
  const now = () => {
    const value = clock();
    if (!Number.isFinite(value)) throw new Error("Invalid MCP rate clock.");
    return value;
  };
  const keys = bucketSet({ capacity, refillPerMinute, max: maxKeys, now });
  const people = bucketSet({
    capacity: personCapacity,
    refillPerMinute: personRefillPerMinute,
    max: maxKeys,
    now,
  });
  const keySlots = slotSet(maxInFlight);
  const personSlots = slotSet(maxInFlightPerPerson);
  let processInFlight = 0;
  let authenticating = 0;

  const requireKey = (key) => {
    if (typeof key !== "string" || !KEY.test(key))
      throw new Error("Invalid MCP rate key.");
  };
  const requirePerson = (id) => {
    if (typeof id !== "string" || !PERSON.test(id))
      throw new Error("Invalid MCP rate person.");
  };
  const busy = (reason) =>
    Object.freeze({
      allowed: false,
      reason,
      retryAfterSeconds: SLOT_RETRY_SECONDS,
    });
  /** The first token and a request slot of `key`, or a refusal that takes neither. */
  function arrive(key) {
    if (keySlots.busy(key)) return busy("in-flight");
    const taken = keys.reserve(key, 1);
    if (!taken.allowed) return { ...taken, reason: "tokens" };
    taken.spend();
    return { allowed: true, release: keySlots.enter(key) };
  }

  return Object.freeze({
    /**
     * Before authentication. A known credential (one with a bucket) pays
     * its first token and takes a request slot: `{allowed: true, known:
     * true, release}`, or a refusal with `retryAfterSeconds` and `reason`
     * (`tokens` or `in-flight`). `{allowed: true, known: false}`: no bucket
     * yet, nothing taken; authenticate (inside `authentication()`), then
     * call `admit`.
     */
    check(key) {
      requireKey(key);
      if (!keys.has(key)) return { allowed: true, known: false };
      return { ...arrive(key), known: true };
    },
    /**
     * After the first successful authentication of a credential `check`
     * did not know: creates its bucket (unless a concurrent request did),
     * then as `check`.
     */
    admit(key) {
      requireKey(key);
      return arrive(key);
    },
    /**
     * After authentication: one of the person's request slots and one
     * token of the person's bucket (`{allowed: true, release}`), or a
     * refusal (`person-in-flight`, `person-tokens`) that takes neither.
     */
    person(id) {
      requirePerson(id);
      if (personSlots.busy(id)) return busy("person-in-flight");
      const taken = people.reserve(id, 1);
      if (!taken.allowed) return { ...taken, reason: "person-tokens" };
      taken.spend();
      return { allowed: true, release: personSlots.enter(id) };
    },
    /**
     * One of the process-wide request slots (`{allowed: true, release}`),
     * or the refusal `process-in-flight`.
     */
    process() {
      if (processInFlight >= maxInFlightTotal) return busy("process-in-flight");
      processInFlight++;
      return {
        allowed: true,
        release: once(() => {
          processInFlight--;
        }),
      };
    },
    /**
     * The rest of a request's cost once its body is read: `tokens` more
     * from the credential's bucket (capped at `capacity - 1`) and, with a
     * `person`, from the person's (capped at `personCapacity - 1`), both or
     * neither. Refused (`tokens` or `person-tokens`): nothing taken, with
     * `retryAfterSeconds` until the tokens are there.
     */
    charge(key, tokens, person) {
      requireKey(key);
      if (person !== undefined) requirePerson(person);
      if (!Number.isSafeInteger(tokens) || tokens < 0)
        throw new Error("Invalid MCP request cost.");
      const own = Math.min(tokens, capacity - 1);
      const shared = Math.min(tokens, personCapacity - 1);
      const fromKey = own === 0 ? null : keys.reserve(key, own);
      if (fromKey && !fromKey.allowed) return { ...fromKey, reason: "tokens" };
      const fromPerson =
        person === undefined || shared === 0
          ? null
          : people.reserve(person, shared);
      if (fromPerson && !fromPerson.allowed)
        return { ...fromPerson, reason: "person-tokens" };
      fromKey?.spend();
      fromPerson?.spend();
      return { allowed: true };
    },
    /**
     * A process-wide slot for authenticating a credential without a bucket:
     * its `release`, or null when `maxAuthenticating` are in progress.
     */
    authentication() {
      if (authenticating >= maxAuthenticating) return null;
      authenticating++;
      return once(() => {
        authenticating--;
      });
    },
    size: () => keys.size(),
    people: () => people.size(),
    inFlight: (key) => keySlots.count(key),
    personInFlight: (id) => personSlots.count(id),
    processInFlight: () => processInFlight,
    authenticating: () => authenticating,
  });
}
