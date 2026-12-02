/**
 * DG-343 (D4c): the stored answer of a generically keyed hosted MCP write.
 *
 * Every hosted MCP write tool (or facade write verb) without its own retry
 * handling takes an optional `idempotencyKey`; protocol.mjs keeps the first
 * answer's identifiers under the operation `mcp.write` in the shared
 * `idempotency_results` store (mcp-retries.mjs) and a replay answers them
 * again. What is kept is the answer's pins only: canonical UUIDs (under any
 * name), an `etag` (or a name ending in `Etag`) shaped like an entity tag, a
 * `version` (or a name ending in `Version`) that is a decimal count, and
 * booleans, at their place in the answer. Titles, names, bodies, text and
 * every other string are dropped, so the store never holds document content
 * (idempotency_results is never changed; the daily job deletes an answer
 * once it is older than the 7-day replay window, migration 126). Leaf module: no
 * imports but the store errors, so the repository validator can use it.
 */
import { StoreError } from "./store-errors.mjs";

/** The idempotency operation of a generically keyed MCP write. */
export const MCP_WRITE_OPERATION = "mcp.write";
/** Most bytes the kept answer may take (its JSON). */
export const MCP_WRITE_ANSWER_BYTES = 8 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ETAG = /^(W\/)?"[\x21\x23-\x5b\x5d-\x7e]{1,200}"$/;
const COUNT = /^(0|[1-9][0-9]{0,18})$/;
const TOOL = /^[a-z][a-z0-9_]{0,63}$/;
const VERB = /^[a-z][a-z-]{0,39}$/;
const NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const MAX_DEPTH = 4;
const MAX_ITEMS = 50;
/** Answer fields the replay sets itself, never kept. */
const OWN_FIELDS = new Set(["verb", "idempotencyKey", "replayed"]);

const etagName = (name) => name === "etag" || /[a-z]Etag$/.test(name);
const countName = (name) => name === "version" || /[a-z]Version$/.test(name);

/** The kept form of `value` found under `name`, or undefined to drop it. */
function kept(name, value, depth) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (UUID.test(value)) return value;
    if (etagName(name) && ETAG.test(value)) return value;
    if (countName(name) && COUNT.test(value)) return value;
    return undefined;
  }
  if (typeof value === "number")
    return countName(name) && Number.isSafeInteger(value) && value >= 0
      ? value
      : undefined;
  if (depth >= MAX_DEPTH || value === null || typeof value !== "object")
    return undefined;
  if (Array.isArray(value)) {
    const items = value
      .slice(0, MAX_ITEMS)
      .map((item) => kept(name, item, depth + 1))
      .filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (!NAME.test(key) || (depth === 0 && OWN_FIELDS.has(key))) continue;
    const pin = kept(key, item, depth + 1);
    if (pin !== undefined) out[key] = pin;
  }
  return Object.keys(out).length || depth === 0 ? out : undefined;
}

/**
 * The pins of a write tool's answer `value` (see the module comment); `{}`
 * when it has none. Over MCP_WRITE_ANSWER_BYTES, only its top-level pins.
 */
export function answerPins(value) {
  const pins = kept("", value, 0) ?? {};
  if (Buffer.byteLength(JSON.stringify(pins)) <= MCP_WRITE_ANSWER_BYTES)
    return pins;
  return Object.fromEntries(
    Object.entries(pins).filter(([, item]) => typeof item !== "object"),
  );
}

/** Whether `value` is exactly its own pins (nothing a projection drops). */
function onlyPins(value) {
  try {
    return (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      JSON.stringify(answerPins(value)) === JSON.stringify(value)
    );
  } catch {
    return false;
  }
}

/**
 * The stored binding `{version: 1, tool, verb?, answer}` of an `mcp.write`
 * key: the tool's name, a facade's verb, and the answer's pins. Anything
 * else is `unavailable`, as every other binding's validator answers.
 */
export function validateMcpWriteBinding(value) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.version !== 1 ||
    typeof value.tool !== "string" ||
    !TOOL.test(value.tool) ||
    (value.verb !== undefined &&
      (typeof value.verb !== "string" || !VERB.test(value.verb))) ||
    Object.keys(value).some(
      (key) => !["version", "tool", "verb", "answer"].includes(key),
    ) ||
    !onlyPins(value.answer)
  )
    throw new StoreError("unavailable");
  return value;
}
