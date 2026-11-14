import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IMAGE_READ_WAIT_MS,
  MAX_IMAGE_READS_PER_PERSON,
  createReadSlots,
} from "../../server/managed/read-slots.mjs";
import { createDatabaseByteStore } from "../../server/managed/byte-store.mjs";

// DG-151: one person's concurrent image reads are limited; a read past the
// limit waits for a slot instead of failing (a refused read is a broken
// image), and a released slot goes to the oldest waiting read.

/** Timers that fire only when the test says so. */
function manualTimers() {
  const pending = new Set();
  return {
    timers: {
      setTimeout(fn, ms) {
        const timer = { fn, ms };
        pending.add(timer);
        return timer;
      },
      clearTimeout(timer) {
        pending.delete(timer);
      },
    },
    fire() {
      for (const timer of [...pending]) {
        pending.delete(timer);
        timer.fn();
      }
    },
    get size() {
      return pending.size;
    },
  };
}

const settled = async (promise) => {
  let state = "pending";
  promise.then(
    () => (state = "resolved"),
    () => (state = "rejected"),
  );
  await new Promise((resolve) => setImmediate(resolve));
  return state;
};

test("DG-151: the defaults are 4 reads at once and a 60 s wait", () => {
  assert.equal(MAX_IMAGE_READS_PER_PERSON, 4);
  assert.equal(IMAGE_READ_WAIT_MS, 60_000);
});

test("DG-151: a read past the limit waits and gets the slot the oldest read frees", async () => {
  const clock = manualTimers();
  const slots = createReadSlots({ perPerson: 2, timers: clock.timers });
  const first = await slots.acquire("ann");
  const second = await slots.acquire("ann");
  const third = slots.acquire("ann");
  const fourth = slots.acquire("ann");
  assert.equal(await settled(third), "pending");
  assert.deepEqual(slots.usage("ann"), { active: 2, waiting: 2 });
  // Another person is not held up by Ann's reads.
  const bob = await slots.acquire("bob");
  first();
  first(); // a second release of the same slot frees nothing more
  assert.equal(await settled(third), "resolved");
  assert.equal(await settled(fourth), "pending");
  assert.deepEqual(slots.usage("ann"), { active: 2, waiting: 1 });
  second();
  assert.equal(await settled(fourth), "resolved");
  (await third)();
  (await fourth)();
  bob();
  assert.deepEqual(slots.usage("ann"), { active: 0, waiting: 0 });
  assert.equal(clock.size, 0, "no wait timer is left behind");
});

test("DG-151: a full queue and a wait past the limit are capacity-exceeded", async () => {
  const clock = manualTimers();
  const slots = createReadSlots({
    perPerson: 1,
    maxWaiting: 1,
    timers: clock.timers,
  });
  const held = await slots.acquire("ann");
  const waiting = slots.acquire("ann");
  await assert.rejects(slots.acquire("ann"), { code: "capacity-exceeded" });
  clock.fire();
  await assert.rejects(waiting, { code: "capacity-exceeded" });
  assert.deepEqual(slots.usage("ann"), { active: 1, waiting: 0 });
  held();
  assert.deepEqual(slots.usage("ann"), { active: 0, waiting: 0 });
});

test("DG-151: a client that goes away leaves the queue; no person is refused", async () => {
  const clock = manualTimers();
  const slots = createReadSlots({ perPerson: 1, timers: clock.timers });
  const held = await slots.acquire("ann");
  const gone = new AbortController();
  const waiting = slots.acquire("ann", gone.signal);
  const next = slots.acquire("ann");
  gone.abort();
  await assert.rejects(waiting, { code: "unavailable" });
  await assert.rejects(slots.acquire("ann", gone.signal), {
    code: "unavailable",
  });
  held();
  assert.equal(await settled(next), "resolved", "the slot skips the gone read");
  (await next)();
  assert.throws(() => slots.acquire(undefined), {
    code: "authentication-required",
  });
});

test("DG-151: the database byte store reads an image one chunk at a time", async () => {
  const image = Buffer.from("0123456789");
  const reads = [];
  const byteStore = createDatabaseByteStore({
    store: {
      read: (work) =>
        work({
          assetBytes: {
            chunk(objectKey, offset, length) {
              reads.push([objectKey, offset, length]);
              return {
                bytes: image.subarray(offset, offset + length),
                total: image.length,
              };
            },
          },
        }),
    },
  });
  const parts = [];
  for await (const part of byteStore.chunks("image/a", image.length, 4))
    parts.push(part);
  assert.deepEqual(reads, [
    ["image/a", 0, 4],
    ["image/a", 4, 4],
    ["image/a", 8, 2],
  ]);
  assert.ok(Buffer.concat(parts).equals(image));
  // A stored length other than the recorded one is unavailable.
  const short = byteStore.chunks("image/a", image.length + 1, 4);
  await assert.rejects(short.next(), { code: "unavailable" });
});
