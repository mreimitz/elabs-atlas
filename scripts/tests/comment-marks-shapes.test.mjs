// DG-207-b: the hand-drawn marks are seeded by the thread id, so the same thread draws the same
// strokes on every render and after a reload; each shape keeps the prototype's geometry; and a
// thread's ink is its author's, a stable hash of their id (owner decision 2026-10-29).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const rough = await load("src/comments/marks/rough.ts");
const ink = await load("src/comments/marks/ink.ts");

/** Every coordinate pair of an SVG path, in order (for a spline: point, control, control, …). */
const points = (d) => {
  const numbers = d.match(/-?\d+(\.\d+)?/g).map(Number);
  const out = [];
  for (let i = 0; i < numbers.length; i += 2)
    out.push([numbers[i], numbers[i + 1]]);
  return out;
};

test("the same thread id draws the same strokes; another id draws other strokes", () => {
  const draw = (id) => {
    const r = rough.threadRng(id);
    return [
      rough.arrowPath(0, 0, 200, 100, 0.12, r, 2),
      rough.rectPath(10, 10, 120, 60, r, 5),
      rough.circlePath(50, 50, 30, 20, r, 1.8),
    ];
  };
  assert.deepEqual(draw("thread-1"), draw("thread-1"));
  assert.notDeepEqual(draw("thread-1"), draw("thread-2"));
  assert.equal(rough.seedOf("thread-1"), rough.seedOf("thread-1"));
  const r = rough.rng(7);
  const values = Array.from({ length: 200 }, () => r());
  assert.ok(values.every((value) => value >= 0 && value < 1));
});

test("an arrow ends exactly on its target point with an open head of two 13 px strokes", () => {
  const d = rough.arrowPath(0, 0, 200, 100, 0.12, rough.threadRng("t"), 2);
  assert.match(d, /^M/);
  const [, head] = d.split(" M");
  const [h1, tip, h2] = points(`M${head}`);
  assert.deepEqual(tip, [200, 100]);
  for (const end of [h1, h2]) {
    const length = Math.hypot(end[0] - tip[0], end[1] - tip[1]);
    assert.ok(Math.abs(length - 13) < 0.2, `head stroke ${length}`);
  }
});

/** The points a spline passes through (its controls left out). */
const onCurve = (d) => points(d).filter((_, index) => index % 3 === 0);

test("a sketched frame stays within its jitter of the box it frames", () => {
  const amp = 5;
  const d = rough.rectPath(100, 50, 300, 120, rough.threadRng("zone"), amp);
  for (const [x, y] of onCurve(d)) {
    assert.ok(x >= 100 - amp && x <= 400 + amp, `x ${x}`);
    assert.ok(y >= 50 - amp && y <= 170 + amp, `y ${y}`);
  }
});

test("a circle stays on its ellipse within the jitter", () => {
  const d = rough.circlePath(0, 0, 40, 20, rough.threadRng("label"), 1.8);
  for (const [x, y] of onCurve(d)) {
    const radius = Math.hypot(x / 40, y / 20);
    assert.ok(radius > 0.9 && radius < 1.1, `radius ${radius}`);
  }
});

// Owner decision 2026-10-29 ("one avatar colour everywhere") replaces DG-207-b's "stored ink
// wins": the ink is the hash of the person's id alone; the server's stored index is not read.
test("a person's ink is a stable hash of their id alone, spread over all six inks", () => {
  const index = ink.inkIndex("user-42");
  assert.equal(ink.inkIndex("user-42"), index, "stable for the same id");
  assert.ok(Number.isInteger(index) && index >= 0 && index < ink.INK_COUNT);
  // FNV-1a of "user-42" is 0x026073ab (39875499), and 39875499 % 6 is 3: the same in every
  // browser and session, so it is pinned here.
  assert.equal(index, 3);
  assert.equal(ink.personInk("user-42"), "var(--comment-ink-3)");
  const spread = new Set(
    Array.from({ length: 60 }, (_, i) => ink.inkIndex(`user-${i}`)),
  );
  assert.equal(spread.size, ink.INK_COUNT, "the hash uses all six inks");
  assert.equal(ink.inkColor(3), "var(--comment-ink-3)");
});

test("an open thread draws in its author's ink, a resolved one in pencil grey", () => {
  const thread = { authorId: "user-42", status: "open" };
  assert.equal(ink.threadInk(thread), ink.personInk("user-42"));
  assert.equal(
    ink.threadInk({ ...thread, status: "resolved" }),
    ink.RESOLVED_INK,
  );
  // A stored index the server still sends changes nothing (owner decision 2026-10-29).
  assert.equal(
    ink.threadInk({ ...thread, authorInk: 0, markerColor: 0 }),
    ink.personInk("user-42"),
  );
});

test("an avatar the design system draws itself takes the same wash through data-person-ink", () => {
  const css = readFileSync(`${root}src/index.css`, "utf8");
  const rule = css.match(
    /\[data-person-ink\] \[data-slot="avatar-fallback"\]\s*\{([^}]*)\}/,
  );
  assert.ok(rule, "the data-person-ink rule");
  const wash = ink.inkWash("var(--person-ink)");
  assert.ok(rule[1].includes(`background-color: ${wash.backgroundColor};`));
  assert.ok(rule[1].includes(`color: ${wash.color};`));
});

test("both themes define the six inks from their chart tokens, lifted for dark", () => {
  const css = readFileSync(`${root}src/index.css`, "utf8");
  for (const theme of ["light", "dark"]) {
    const block = css.match(
      new RegExp(
        `\\[data-color-scheme="${theme}"\\]\\s*\\{([^}]*--comment-ink-0[^}]*)\\}`,
      ),
    );
    assert.ok(block, `${theme} block`);
    ink.INK_TOKENS[theme].forEach((token, index) =>
      assert.match(
        block[1],
        new RegExp(`--comment-ink-${index}:\\s*var\\(${token}\\)`),
      ),
    );
  }
  assert.equal(new Set(ink.INK_TOKENS.light).size, 6);
  assert.equal(new Set(ink.INK_TOKENS.dark).size, 6);
});
