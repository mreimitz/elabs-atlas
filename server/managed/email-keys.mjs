import { createHash } from "node:crypto";
import { canonicalMetadata } from "./content-compatibility.mjs";
import { StoreError } from "./store-errors.mjs";
import { requireUuid } from "./facts.mjs";

/**
 * The optional Idempotency-Key of the three email writes (DG-504 milestone 1;
 * table `email_request_keys`, migration 119). The service calls `keyed`
 * after its own authorization read and before any email leaves:
 *
 * 1. `claim` in its own committed transaction: a new key is claimed
 *    ('sending'); the same key with the same request after a finished send
 *    answers the stored result (no email, no audit row); with another request
 *    409 `idempotency-conflict`; while the first send runs (or after a crash
 *    mid-send) 409 `idempotency-in-progress` until the claim is 24 hours old.
 * 2. `send()` runs. It answers `{ value, sent }`: `sent` false means no
 *    email can have left (nothing to send, mail off, every recipient
 *    refused), and the claim is given back. A throw gives the claim back
 *    only when the error says nothing left (`error.unsent === true`, or a
 *    refusal raised before the first send); otherwise it stays 'sending'.
 * 3. `finish` stores `value` for replay, before the caller's audit write
 *    when `send` calls `keep(value)` itself, else right after `send`.
 *
 * Without a key `keyed` only runs `send()`. Each transaction gates with
 * `c.authenticate(tx, actor)` first, as every write does.
 */
export function createEmailKeys(c) {
  const fingerprint = (actor, operation, request) => {
    let text;
    try {
      text = canonicalMetadata({
        version: 1,
        tenantId: c.settings.tenantId,
        actorId: actor.id,
        operation,
        request,
      });
    } catch (cause) {
      throw new StoreError("invalid-input", { cause });
    }
    return `sha256:${createHash("sha256").update(text).digest("hex")}`;
  };
  return {
    /**
     * `request`: everything that decides what is sent (target ID and the
     * validated body), as plain JSON. `send()` answers `{ value, sent }`
     * and may take `{ keep }`, a function that stores `value` for replay.
     */
    async keyed({ actor, operation, key, request, send }) {
      if (key === undefined) return (await send({ keep: null })).value;
      requireUuid(key);
      const identity = {
        tenantId: c.settings.tenantId,
        actorId: actor.id,
        operation,
        key,
      };
      const earlier = await c.store.transaction(async (tx) => {
        await c.authenticate(tx, actor);
        return tx.emailRequestKeys.claim({
          ...identity,
          fingerprint: fingerprint(actor, operation, request),
        });
      });
      if (earlier.result) return earlier.result;
      let kept = false;
      // Stores the answer once. A failure leaves the claim 'sending' (a
      // repeat answers idempotency-in-progress until it expires), never a
      // second email, so it does not fail the request whose email left.
      const keep = async (value) => {
        if (kept) return;
        kept = true;
        try {
          await c.store.transaction(async (tx) => {
            await c.authenticate(tx, actor);
            await tx.emailRequestKeys.finish({ ...identity, result: value });
          });
        } catch {
          // See above.
        }
      };
      const giveBack = async () => {
        try {
          await c.store.transaction(async (tx) => {
            await c.authenticate(tx, actor);
            await tx.emailRequestKeys.release(identity);
          });
        } catch {
          // The claim then expires on its own; the answer stays the send's.
        }
      };
      let outcome;
      try {
        outcome = await send({ keep });
      } catch (error) {
        if (!kept && error?.unsent === true) await giveBack();
        throw error;
      }
      if (!outcome.sent) await giveBack();
      else if (!kept) await keep(outcome.value);
      return outcome.value;
    },
  };
}

/** Marks an error raised before any email of the request could leave. */
export const unsent = (error) => {
  if (error !== null && typeof error === "object" && Object.isExtensible(error))
    Object.defineProperty(error, "unsent", { value: true });
  return error;
};
