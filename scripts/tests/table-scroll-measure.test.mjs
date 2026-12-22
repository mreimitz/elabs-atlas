/**
 * DG-585: the pure parts of scripts/table-scroll-measure.mjs (frame intervals, statistics and
 * the pass rule). No browser and no server. Each assertion fails if `verdict` always passed.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  LIMITS,
  builtFile,
  frameIntervals,
  frameStats,
  verdict,
} from "../table-scroll-measure.mjs";

/** `n` intervals of `base` ms where every `every`-th one is `slow` ms instead. */
function stream(n, base, every = 0, slow = base) {
  return Array.from({ length: n }, (_, i) =>
    every && i % every === 0 ? slow : base,
  );
}

test("frameIntervals turns timestamps into the gaps between frames", () => {
  assert.deepEqual(frameIntervals([0, 16, 33, 50]), [16, 17, 17]);
  assert.deepEqual(frameIntervals([5]), []);
  assert.deepEqual(frameIntervals([]), []);
});

test("frameStats reports fps, percentiles and the long-frame share", () => {
  assert.equal(frameStats([]), null);
  const s = frameStats(stream(100, 16.7, 10, 40));
  assert.equal(s.frames, 100);
  assert.equal(s.p50Ms, 16.7);
  assert.equal(s.maxMs, 40);
  assert.equal(s.longFrames, 10);
  assert.equal(s.longShare, 0.1);
});

test("a steady 16.7 ms stream passes", () => {
  const v = verdict(stream(1200, 16.7));
  assert.equal(v.pass, true);
  assert.equal(v.refused, false);
  assert.deepEqual(v.checks, { medianFps: true, p95: true, longFrames: true });
  assert.ok(v.stats.medianFps >= LIMITS.minMedianFps);
});

test("10 percent of frames at 40 ms fails on long frames", () => {
  const v = verdict(stream(1200, 16.7, 10, 40));
  assert.equal(v.pass, false);
  assert.equal(v.checks.longFrames, false);
  assert.equal(v.stats.longShare, 0.1);
});

test("3 percent of frames at 40 ms still passes", () => {
  // 1200 / 34 = about 3 percent: under the 5 percent allowed and under p95.
  const v = verdict(stream(1200, 16.7, 34, 40));
  assert.equal(v.pass, true);
  assert.equal(v.checks.longFrames, true);
});

test("a median of 50 fps fails on the median", () => {
  const v = verdict(stream(1200, 20));
  assert.equal(v.pass, false);
  assert.equal(v.stats.medianFps, 50);
  assert.equal(v.checks.medianFps, false);
  // 20 ms is within the p95 limit and is not a long frame: only the median fails.
  assert.equal(v.checks.p95, true);
  assert.equal(v.checks.longFrames, true);
});

test("a slow tail fails on p95 alone", () => {
  // 10 percent of frames at 22 ms: p95 is 22 ms, but 22 ms is not a long frame.
  const v = verdict(stream(1200, 16.7, 10, 22));
  assert.equal(v.pass, false);
  assert.equal(v.checks.p95, false);
  assert.equal(v.checks.longFrames, true);
  assert.equal(v.checks.medianFps, true);
});

test("an empty or one-frame stream is refused, not passed", () => {
  for (const times of [[], [16.7], [], null, undefined]) {
    const v = verdict(times);
    assert.equal(v.pass, false);
    assert.equal(v.refused, true);
    assert.match(v.reason, /frames measured/);
  }
  // Too short to prove anything, though every frame is fast.
  assert.equal(verdict(stream(LIMITS.minFrames - 1, 16.7)).pass, false);
  assert.equal(verdict(stream(LIMITS.minFrames, 16.7)).pass, true);
});

test("builtFile answers the page's own files from the build, never the API, another site or a file outside it", () => {
  const base = mkdtempSync(join(tmpdir(), "atlas-built-file-"));
  try {
    const build = join(base, "build");
    mkdirSync(join(build, "assets"), { recursive: true });
    writeFileSync(join(build, "index.html"), "page");
    writeFileSync(join(build, "assets", "a.js"), "script");
    writeFileSync(join(base, "secret.txt"), "outside");
    const at = "http://localhost:4000";
    const file = (path, site = at) => builtFile(build, at, `${site}${path}`);
    assert.equal(file("/"), join(build, "index.html"));
    assert.equal(file("/#m/doc/1"), join(build, "index.html"));
    assert.equal(file("/assets/a.js?v=1"), join(build, "assets", "a.js"));
    assert.equal(file("/assets"), null, "a folder is no file");
    assert.equal(file("/assets/none.js"), null);
    assert.equal(file("/api/v1/personal"), null);
    assert.equal(file("/assets/a.js", "http://localhost:4001"), null);
    assert.equal(file("/%2e%2e%2fsecret.txt"), null);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
