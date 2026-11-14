import { randomUUID } from "node:crypto";
import { logSafely } from "./http.mjs";
import { errorChain } from "./error-chain.mjs";

/**
 * The one-time Public catch-up (owner decision 2026-11-04): what owners left
 * unpublished in Public is published once per server start, on an
 * administrator's first Public read, as that administrator.
 *
 * Production incident 2026-11-07: the first real run (GitHub #25 stopped a
 * lapsed starter run from skipping it) published hundreds of heads one by
 * one inside the administrator's Public read, so Public never loaded, and
 * every later administrator read started another run beside it, holding the
 * database pool and slowing every other request. So:
 *
 * - `start(actor)` waits only for the decision (whether `actor` may run it
 *   and what is pending: `reviewServices.publishUnpublishedPublic` calls its
 *   `started` option once the list is known), never for the publishing,
 *   which continues in the background.
 * - At most one run at a time: a read while a run is in progress starts
 *   nothing. A skipped run (not an administrator, a starter run holding its
 *   lease), a paused one (its administrator's evidence about to end,
 *   `public-catch-up-paused`) or a failed one leaves the catch-up for a
 *   later read; a finished one ends it for this process.
 * - It logs `public-catch-up-started` (how many heads) and, when it
 *   published or left something, `public-catch-up` with its duration, then
 *   up to 200 `public-catch-up-stuck` (GitHub #25).
 * - Production 2026-11-07 (a run published none of 54 heads, and its pause
 *   kept no refusal): it logs `public-catch-up-head` for each of its first
 *   MAX_HEAD_LOGS tries, with the outcome, the refusal's code and its
 *   content-free cause chain (`errorChain`, naming the failing check), how
 *   long it waited for exclusive work and how long it took.
 *
 * `start` never rejects. `idle()` resolves when no run is in progress
 * (tests and shutdown).
 */
const MAX_HEAD_LOGS = 300;
export function createPublicCatchUp({
  reviewServices,
  logger,
  publishBlock,
  clock = Date.now,
}) {
  const log = (entry) => logSafely(logger ?? (() => {}), entry);
  let running = null,
    finished = false;
  async function run(actor, started) {
    const startedAt = clock();
    let heads = 0;
    const tried = ({ documentId, published, error, waitMs, durationMs }) => {
      if (++heads > MAX_HEAD_LOGS) return;
      log({
        event: "public-catch-up-head",
        documentId,
        outcome: error ? "refused" : published ? "published" : "unchanged",
        waitMs,
        durationMs,
        ...(error ? { ...publishBlock(error), cause: errorChain(error) } : {}),
      });
    };
    try {
      const result = await reviewServices.publishUnpublishedPublic({
        actor,
        requestId: randomUUID(),
        started: (pending) => {
          log({ event: "public-catch-up-started", pending });
          started();
        },
        tried,
      });
      if (result.skipped) return;
      // Production 2026-11-07: stopped before its administrator's evidence
      // ended; a later administrator's read continues it.
      if (result.paused) {
        log({
          event: "public-catch-up-paused",
          published: result.published,
          left: result.paused.left,
          durationMs: clock() - startedAt,
        });
        return;
      }
      finished = true;
      if (result.published || result.failed)
        log({
          event: "public-catch-up",
          published: result.published,
          failed: result.failed,
          durationMs: clock() - startedAt,
        });
      for (const { documentId, error } of (result.stuck ?? []).slice(0, 200))
        log({
          event: "public-catch-up-stuck",
          documentId,
          ...publishBlock(error),
        });
    } catch (error) {
      log({
        event: "public-catch-up-failed",
        code: typeof error?.code === "string" ? error.code : "failed",
      });
    }
  }
  return Object.freeze({
    start(actor) {
      if (
        finished ||
        running ||
        typeof reviewServices?.publishUnpublishedPublic !== "function"
      )
        return Promise.resolve();
      return new Promise((resolve) => {
        const current = Promise.resolve()
          .then(() => run(actor, resolve))
          .finally(() => {
            if (running === current) running = null;
            resolve();
          });
        running = current;
      });
    },
    idle() {
      return running ?? Promise.resolve();
    },
  });
}
