import assert from "node:assert/strict";
import test from "node:test";
import { loadLine, loadWatch } from "../load-watch.mjs";

function fakeClock(values) {
  let tick = null;
  const reads = [...values];
  return {
    read: () => reads.shift(),
    setTimer: (fn) => {
      tick = fn;
      return { unref() {} };
    },
    clearTimer: () => {
      tick = null;
    },
    fire: () => tick?.(),
  };
}

test("start, end and peak over the measured part; over the limit is not quiet", () => {
  const clock = fakeClock([2.1, 3.4, 2.6]);
  const watch = loadWatch({ limit: 3, ...clock });
  watch.start();
  clock.fire();
  const summary = watch.stop();
  assert.deepEqual(summary, {
    limit: 3,
    intervalMs: 5000,
    atStart: 2.1,
    atEnd: 2.6,
    peak: 3.4,
    samples: 3,
    quiet: false,
  });
  assert.match(loadLine(summary), /NOT QUIET \(over 3\)/);
});

test("a peak at the limit is quiet, and no limit is always quiet", () => {
  const atLimit = fakeClock([1.2, 3]);
  const watch = loadWatch({ limit: 3, ...atLimit });
  watch.start();
  const summary = watch.stop();
  assert.equal(summary.quiet, true);
  assert.match(
    loadLine(summary),
    /quiet \(at or under 3\), the targets are judged/,
  );

  const free = fakeClock([40, 50]);
  const open = loadWatch({ ...free });
  open.start();
  assert.equal(open.stop().quiet, true);
});

test("stop twice keeps the summary, a start after the run does nothing, unsampled says so", () => {
  const clock = fakeClock([1, 2, 9]);
  const watch = loadWatch({ limit: 3, ...clock });
  assert.equal(watch.stop(), null);
  assert.equal(loadLine(null), "load: not sampled");
  watch.start();
  const first = watch.stop();
  assert.deepEqual(watch.stop(), first);
  watch.start();
  assert.deepEqual(watch.stop(), first);
});
