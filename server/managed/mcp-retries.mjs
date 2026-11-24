/**
 * DG-343 (D4c): the store side of the generic hosted MCP retry key
 * (protocol.mjs, `keyedWrite`). A key is scoped to tenant, actor and the
 * operation `mcp.write` in the shared `idempotency_results` store; its
 * fingerprint is the SHA-256 of the tool's name, a facade's verb and the
 * arguments without the key, so the same key on another tool or with other
 * arguments is `conflict`. Both calls are write transactions through the
 * service gate: a suspended person, a revoked key and the read-only outage
 * grace (`session-read-only`) are refused before the store is read, so a
 * replay is refused exactly when a fresh write would be. The stored binding
 * holds the answer's pins only (mcp-retry-binding.mjs).
 */
import { createHash } from "node:crypto";
import { canonicalMetadata } from "./content-compatibility.mjs";
import {
  MCP_WRITE_ANSWER_BYTES,
  MCP_WRITE_OPERATION,
  answerPins,
  validateMcpWriteBinding,
} from "./mcp-retry-binding.mjs";
import { createServiceContext } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The metadata a key's record may take: the binding plus its fingerprint. */
const RECORD_BYTES = String(MCP_WRITE_ANSWER_BYTES + 1024);

export function createMcpRetries({ store, ...config } = {}) {
  if (
    typeof store?.read !== "function" ||
    typeof store?.transaction !== "function"
  )
    throw new Error("Invalid MCP retry configuration.");
  const c = createServiceContext({ store, ...config });

  /** The record identity and fingerprint of `key` for `request`. */
  function keyed(actor, key, request) {
    if (typeof key !== "string" || !UUID.test(key) || !UUID.test(actor?.id))
      throw new StoreError("invalid-input");
    const identity = {
      tenantId: c.settings.tenantId,
      actorId: actor.id,
      operation: MCP_WRITE_OPERATION,
      key,
    };
    let text;
    try {
      text = canonicalMetadata({ version: 1, ...identity, request });
    } catch (cause) {
      throw new StoreError("invalid-input", { cause });
    }
    return {
      identity,
      fingerprint: `sha256:${createHash("sha256").update(text).digest("hex")}`,
    };
  }

  /** The stored binding of `retry` read behind its lock, or null; another fingerprint is conflict. */
  function bindingOf(record, retry) {
    if (!record) return null;
    if (record.fingerprint !== retry.fingerprint)
      throw new StoreError("conflict");
    return validateMcpWriteBinding(record.result);
  }

  return Object.freeze({
    /**
     * The first answer's binding for `key` and `request` (`{version: 1, tool, arguments}`),
     * or null when the key is new.
     */
    async find({ actor, key, request }) {
      const retry = keyed(actor, key, request);
      return store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        await tx.idempotency.lockOnly(retry.identity);
        const { record } = await tx.idempotency.getBounded({
          ...retry.identity,
          maxBytes: RECORD_BYTES,
        });
        return bindingOf(record, retry);
      });
    },
    /**
     * Keeps the pins of `value`, the answer of `tool` (and `verb`), under `key`. A key a
     * concurrent call stored first keeps that first answer, which is returned.
     */
    async record({ actor, key, request, tool, verb, value }) {
      const retry = keyed(actor, key, request);
      const binding = validateMcpWriteBinding({
        version: 1,
        tool,
        ...(verb === undefined ? {} : { verb }),
        answer: answerPins(value),
      });
      return store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        await tx.idempotency.lockOnly(retry.identity);
        const { record } = await tx.idempotency.getBounded({
          ...retry.identity,
          maxBytes: RECORD_BYTES,
        });
        const earlier = bindingOf(record, retry);
        if (earlier) return earlier;
        await tx.idempotency.putBounded({
          ...retry.identity,
          fingerprint: retry.fingerprint,
          result: binding,
          maxBytes: RECORD_BYTES,
        });
        return binding;
      });
    },
  });
}
