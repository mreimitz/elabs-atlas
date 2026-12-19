import assert from "node:assert/strict";
import { test } from "node:test";
import { loadWatch } from "./helpers/whiteboard-timing-load.mjs";

/** A watch on a scripted reader and a manual timer: `tick()` takes one interval sample. */
function scripted(values, limit) {
  const queue = [...values];
  let tick = null;
  const watch = loadWatch({
    limit,
    read: () => queue.shift(),
    setTimer: (fn) => ((tick = fn), { id: 1 }),
    clearTimer: () => (tick = null),
  });
  return { watch, tick: () => tick() };
}

test("the load watch reports start, end and peak over the measured part only", () => {
  const { watch, tick } = scripted([10.5, 11.2, 13.7, 9.1, 8.4], 12);
  assert.equal(watch.summary(), null, "nothing before start");
  watch.start();
  tick();
  tick();
  tick();
  const summary = watch.stop();
  assert.deepEqual(summary, {
    limit: 12,
    intervalMs: 5000,
    atStart: 10.5,
    atEnd: 8.4,
    peak: 13.7,
    samples: 5,
    discarded: true,
  });
});

test("a run whose peak stays at or under the limit is kept; without a limit nothing is discarded", () => {
  const kept = scripted([11, 12, 11.5], 12);
  kept.watch.start();
  kept.tick();
  assert.equal(kept.watch.stop().discarded, false);
  const free = scripted([30, 31], null);
  free.watch.start();
  assert.equal(free.watch.stop().discarded, false);
});

test("stop is idempotent and start after a run does not restart it", () => {
  const { watch } = scripted([5, 6, 7], 12);
  watch.start();
  const first = watch.stop();
  watch.start();
  assert.deepEqual(watch.stop(), first);
});
