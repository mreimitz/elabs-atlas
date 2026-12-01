import { createHash } from "node:crypto";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { StoreError } from "./store-errors.mjs";
import { requireUuid } from "./facts.mjs";

/**
 * The optional Idempotency-Key of the HTTP creates that keep their answer in
 * the create's own transaction (DG-504 milestone 2): a comment thread, a
 * reply and a folder. Their keys live in `idempotency_results` under these
 * operations, scoped to tenant, person and operation; the stored answer
 * holds the created ids only, never text or names (platform.mjs validates
 * its exact shape). A document's and a story's key is DG-343's
 * `content.create` (content-services.mjs).
 *
 * From milestone 3 the hosted MCP folder_create, comment_create and
 * comment_reply pass their `idempotencyKey` to the same services, so a key
 * sent over HTTP and repeated over MCP (or the other way) answers the first
 * item. A key those tools kept before milestone 3 lives in the generic MCP
 * key space (`mcp.write`, mcp-retries.mjs); protocol.mjs looks there first,
 * so it still replays.
 */
export const COMMENT_THREAD_CREATE_OPERATION = "comment.thread.create";
export const COMMENT_REPLY_OPERATION = "comment.reply";
export const FOLDER_CREATE_OPERATION = "folder.create";

/** A stored answer is a few ids; anything near this size is not one. */
const ANSWER_MAX_BYTES = "2048";

export function createRequestKeys(c) {
  return Object.freeze({
    /**
     * The retry identity of a keyed request, or null without a key.
     * `request`: what the caller sent that decides the write (the target id
     * and the body), as plain JSON; undefined members are left out. The
     * fingerprint is the SHA-256 of its canonical form under tenant, person
     * and operation.
     */
    retry(actor, operation, key, request) {
      if (key === undefined) return null;
      requireUuid(key);
      requireUuid(actor?.id);
      let text;
      try {
        text = canonicalMetadata({
          version: 1,
          tenantId: c.settings.tenantId,
          actorId: actor.id,
          operation,
          request: JSON.parse(JSON.stringify(request)),
        });
      } catch (cause) {
        throw new StoreError("invalid-input", { cause });
      }
      return {
        identity: {
          tenantId: c.settings.tenantId,
          actorId: actor.id,
          operation,
          key,
        },
        fingerprint: `sha256:${createHash("sha256").update(text).digest("hex")}`,
      };
    },
    /**
     * The earlier answer's ids for `retry`, or null. `lock`: inside the
     * writing transaction, behind the key's advisory lock, so a concurrent
     * duplicate waits for the first and then replays it. The same key with
     * another request is `idempotency-conflict`.
     */
    async earlier(tx, retry, { lock }) {
      if (!retry) return null;
      if (lock) await tx.idempotency.lockOnly(retry.identity);
      const { record } = await tx.idempotency.getBounded({
        ...retry.identity,
        maxBytes: ANSWER_MAX_BYTES,
      });
      if (!record) return null;
      if (record.fingerprint !== retry.fingerprint)
        throw new StoreError("idempotency-conflict");
      return record.result;
    },
    /** Stores the created ids in the create's own transaction. */
    async keep(tx, retry, result) {
      if (!retry) return;
      await tx.idempotency.putBounded({
        ...retry.identity,
        fingerprint: retry.fingerprint,
        result,
        maxBytes: ANSWER_MAX_BYTES,
      });
    },
  });
}
