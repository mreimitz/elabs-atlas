import { StoreError } from "./store-errors.mjs";

/**
 * DG-151: a per-person limit on concurrent image reads (supervisor decision
 * overnight 2026-11-02, owner to confirm). A page shows every image of a
 * document at once and the browser asks for them together, so a read past
 * the limit waits for a free slot instead of failing: a refused read would
 * be a broken image. Only a person with `maxWaiting` reads already waiting,
 * or a read that waited `waitMs`, is refused (`capacity-exceeded`, 429).
 *
 * - `acquire(person, signal)` resolves to the slot's release, safe to call
 *   more than once; a release hands the slot to the person's oldest waiting
 *   read. An aborted `signal` (the client went away) takes a waiting read
 *   out of the queue.
 * - Per process: every replica limits its own reads.
 */
export const MAX_IMAGE_READS_PER_PERSON = 4;
/** Reads one person may have waiting: one document's images all fit. */
export const MAX_WAITING_IMAGE_READS_PER_PERSON = 500;
export const IMAGE_READ_WAIT_MS = 60_000;

export function createReadSlots({
  perPerson = MAX_IMAGE_READS_PER_PERSON,
  maxWaiting = MAX_WAITING_IMAGE_READS_PER_PERSON,
  waitMs = IMAGE_READ_WAIT_MS,
  timers = { setTimeout, clearTimeout },
} = {}) {
  /** person -> { active, waiting: [{ grant, refuse }] } */
  const people = new Map();

  function slotFor(person, entry) {
    entry.active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.active--;
      const next = entry.waiting.shift();
      if (next) next.grant();
      else if (entry.active === 0) people.delete(person);
    };
  }

  function acquire(person, signal) {
    if (typeof person !== "string" || !person)
      throw new StoreError("authentication-required");
    if (signal?.aborted) return Promise.reject(new StoreError("unavailable"));
    let entry = people.get(person);
    if (!entry) people.set(person, (entry = { active: 0, waiting: [] }));
    if (entry.active < perPerson)
      return Promise.resolve(slotFor(person, entry));
    if (entry.waiting.length >= maxWaiting)
      return Promise.reject(
        new StoreError("capacity-exceeded", { reason: "busy" }),
      );
    return new Promise((resolve, reject) => {
      const leave = (error) => {
        timers.clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const at = entry.waiting.indexOf(waiter);
        if (at >= 0) entry.waiting.splice(at, 1);
        if (entry.active === 0 && entry.waiting.length === 0)
          people.delete(person);
        reject(error);
      };
      const onAbort = () => leave(new StoreError("unavailable"));
      const waiter = {
        grant() {
          timers.clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(slotFor(person, entry));
        },
      };
      const timer = timers.setTimeout(
        () => leave(new StoreError("capacity-exceeded", { reason: "busy" })),
        waitMs,
      );
      timer?.unref?.();
      signal?.addEventListener("abort", onAbort, { once: true });
      entry.waiting.push(waiter);
    });
  }

  return Object.freeze({
    acquire,
    /** For tests: reads in progress and waiting for `person`. */
    usage: (person) => {
      const entry = people.get(person);
      return {
        active: entry?.active ?? 0,
        waiting: entry?.waiting.length ?? 0,
      };
    },
  });
}
