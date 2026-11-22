/**
 * DG-362: the bounded line edit script behind the review diff (server/managed/line-diff.mjs).
 * The diff's shape through the server's compare is proven in managed-exact-diff.test.mjs; these
 * cases are the script's own: when it is minimal, its caps, and the hunk body it writes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hunkBody,
  lineScript,
  MAX_EDIT_DISTANCE,
} from "../../server/managed/line-diff.mjs";

/** A small deterministic generator (mulberry32). */
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("past the edit cap the script is not minimal: the changed middle is replaced", () => {
  const lines = (tag, count) =>
    Array.from({ length: count }, (_, i) => `${tag}${i}\n`).join("");
  assert.ok(1200 > MAX_EDIT_DISTANCE);
  const script = lineScript(
    `head\n${lines("a", 600)}tail\n`,
    `head\n${lines("b", 600)}tail\n`,
  );
  assert.equal(script.minimal, false, "1200 edits is past the cap");
  // Within the cap the same kind of change is minimal.
  assert.equal(
    lineScript(
      `head\n${lines("a", 400)}tail\n`,
      `head\n${lines("b", 400)}tail\n`,
    ).minimal,
    true,
  );
});

test("past the work cap the script takes the same exact fallback", () => {
  const capped = lineScript("x\na\ny\n", "x\nb\ny\n", {
    maxEdits: 10,
    maxWork: 1,
  });
  assert.equal(capped.minimal, false);
  assert.equal(hunkBody(capped), " x\n-a\n+b\n y\n");
  const free = lineScript("x\na\nm\nb\ny\n", "x\nc\nm\nd\ny\n");
  assert.equal(free.minimal, true);
  assert.equal(hunkBody(free), " x\n-a\n+c\n m\n-b\n+d\n y\n");
});

test("the hunk body marks each open last line, removed lines before added ones", () => {
  assert.equal(
    hunkBody(lineScript("a\nz", "b\nz")),
    "-a\n+b\n z\n\\ No newline at end of file\n",
  );
  assert.equal(
    hunkBody(lineScript("a\nz", "a\nz\n")),
    " a\n-z\n\\ No newline at end of file\n+z\n",
  );
  assert.equal(
    hunkBody(lineScript("", "q")),
    "+q\n\\ No newline at end of file\n",
  );
});

test("large adversarial inputs: minimal where few lines change, bounded where many do", () => {
  const next = random(7);
  const wide = (c) => `${c.repeat(90)}\n`;
  const binary = () =>
    Array.from({ length: 20000 }, () => wide(next() < 0.5 ? "a" : "b"));
  const original = binary();
  const flipped = original.slice();
  for (let i = 0; i < 400; i++) {
    const at = Math.floor(next() * flipped.length);
    flipped[at] = flipped[at] === wide("a") ? wide("b") : wide("a");
  }
  const distinct = (tag) =>
    Array.from(
      { length: 20000 },
      (_, i) => `${tag}${String(i).padStart(90, "0")}\n`,
    ).join("");
  for (const [name, before, after, minimal] of [
    [
      "400 flips in a two-line alphabet",
      original.join(""),
      flipped.join(""),
      true,
    ],
    [
      "two unrelated two-line-alphabet texts",
      binary().join(""),
      binary().join(""),
      false,
    ],
    ["no line in common", distinct("a"), distinct("b"), false],
    [
      "one line against a shifted copy",
      `${"x\n".repeat(600000)}p\n`,
      `q\n${"x\n".repeat(600000)}`,
      true,
    ],
  ]) {
    const started = performance.now();
    const script = lineScript(before, after);
    const elapsed = performance.now() - started;
    assert.equal(script.minimal, minimal, name);
    assert.ok(elapsed < 3000, `${name}: ${elapsed} ms`);
  }
});
