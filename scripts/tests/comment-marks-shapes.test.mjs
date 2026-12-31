// DG-207-b: the hand-drawn marks are seeded by the thread id, so the same thread draws the same
// strokes on every render and after a reload; each shape keeps the prototype's geometry; and a
// thread's ink is its author's, a stable hash of their id (owner decision 2026-10-29).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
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
test("a person's ink is a stable hash of their id alone, spread over all eight inks", () => {
  const index = ink.inkIndex("user-42");
  assert.equal(ink.inkIndex("user-42"), index, "stable for the same id");
  assert.ok(Number.isInteger(index) && index >= 0 && index < ink.INK_COUNT);
  // FNV-1a of "user-42" is 0x026073ab (39875499), and 39875499 % 8 is 3: the same in every
  // browser and session, so it is pinned here.
  assert.equal(index, 3);
  assert.equal(ink.personInk("user-42"), "var(--comment-ink-3)");
  const spread = new Set(
    Array.from({ length: 60 }, (_, i) => ink.inkIndex(`user-${i}`)),
  );
  assert.equal(spread.size, ink.INK_COUNT, "the hash uses all eight inks");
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

/** A theme's custom properties, comments left out. */
const themeTokens = (file) => {
  const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries(
    [...css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+);/g)].map(([, name, value]) => [
      name,
      value.trim(),
    ]),
  );
};
/** A token's value once every `var()` is followed. */
const resolved = (tokens, name) => {
  let value = tokens[name];
  for (let step = 0; step < 12; step++) {
    const next = value?.match(/^var\((--[\w-]+)\)$/);
    if (!next) break;
    value = tokens[next[1]];
  }
  assert.ok(value, `${name} has a value`);
  return value;
};
/** An `oklch()` value as OKLab: [L, a, b]. */
const oklab = (value) => {
  const parts = value.match(
    /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*\)$/,
  );
  assert.ok(parts, `an opaque oklch colour: ${value}`);
  const hue = (Number(parts[4]) * Math.PI) / 180;
  const chroma = Number(parts[3]);
  return [
    Number(parts[1]) / (parts[2] ? 100 : 1),
    chroma * Math.cos(hue),
    chroma * Math.sin(hue),
  ];
};
/** WCAG relative luminance of an OKLab colour, clipped to sRGB. */
const luminance = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const [red, green, blue] = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((channel) => Math.min(1, Math.max(0, channel)));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const contrast = (one, other) => {
  const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
};
/** `color-mix(in oklab, one percent%, other)`. */
const mix = (one, percent, other) =>
  one.map((v, i) => (v * percent + other[i] * (100 - percent)) / 100);

test("both themes read the pack's people colours first and the one fallback table second", () => {
  assert.equal(ink.INK_COUNT, 8);
  const css = readFileSync(`${root}src/index.css`, "utf8");
  for (const theme of ["light", "dark"]) {
    const block = css.match(
      new RegExp(
        `\\[data-color-scheme="${theme}"\\]\\s*\\{([^}]*--comment-ink-0[^}]*)\\}`,
      ),
    );
    assert.ok(block, `${theme} block`);
    assert.deepEqual(
      [
        ...block[1].matchAll(
          /--comment-ink-(\d+):\s*var\(\s*(--[\w-]+),\s*var\((--[\w-]+)\)\s*\);/g,
        ),
      ].map(([, index, own, fallback]) => [Number(index), own, fallback]),
      ink.INK_TOKENS[theme].map((token, index) => [
        index,
        ink.personInkToken(index),
        token,
      ]),
    );
    assert.equal(ink.INK_TOKENS[theme].length, ink.INK_COUNT);
  }
});

const STATUS = ["--destructive", "--warning", "--success"];
/** The least OKLab distance of an ink to the grey of a resolved thread. */
const GREY_FLOOR = 0.09;
const apart = (one, other) => Math.hypot(...one.map((v, i) => v - other[i]));

/** Holds eight inks to the limits: 3:1 is what a mark's stroke needs (non-text contrast), 4.5:1
 * what initials need; no two alike, none a status colour, each clear of a resolved thread's grey. Reports how far apart they are. */
function checkInks(t, tokens, names) {
  const colour = (name) => oklab(resolved(tokens, name));
  const failures = [];
  for (const [index, name] of names.entries()) {
    const stroke = contrast(colour(name), colour("--canvas"));
    const letters = contrast(
      mix(colour(name), ink.INK_WASH.letters, colour("--foreground")),
      mix(colour(name), ink.INK_WASH.fill, colour("--card")),
    );
    t.diagnostic(
      `ink ${index} ${name}: stroke ${stroke.toFixed(2)}, initials ${letters.toFixed(2)}`,
    );
    if (stroke < 3) failures.push(`ink ${index} stroke ${stroke.toFixed(2)}`);
    if (letters < 4.5)
      failures.push(`ink ${index} initials ${letters.toFixed(2)}`);
  }
  assert.deepEqual(failures, []);
  const inks = names.map(colour);
  const nearest = (token) =>
    Math.min(...inks.map((one) => apart(one, colour(token))));
  const pairs = inks.flatMap((one, i) =>
    inks.slice(i + 1).map((other) => apart(one, other)),
  );
  const grey = ink.RESOLVED_INK.slice(4, -1);
  t.diagnostic(
    `closest pair ${Math.min(...pairs).toFixed(4)}; closest to ${[grey, ...STATUS].map((token) => `${token} ${nearest(token).toFixed(4)}`).join(", ")}`,
  );
  assert.equal(names.length, ink.INK_COUNT);
  assert.ok(Math.min(...pairs) > 0, "no two inks have the same value");
  assert.ok(
    nearest(grey) >= GREY_FLOOR,
    `an ink is ${nearest(grey).toFixed(4)} from the resolved grey, under ${GREY_FLOOR}`,
  );
  for (const token of STATUS)
    assert.ok(nearest(token) > 0, `no ink is ${token}`);
}

// DG-664: computed from each pack's own theme files, so a pack or a token that changes is checked
// again. Every pack is held to the limits twice: with the people colours it names, and without.
for (const pack of readdirSync(`${root}pack`, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name))
  for (const theme of ["light", "dark"]) {
    const tokens = themeTokens(`${root}pack/${pack}/theme/${theme}.css`);
    const own = Array.from({ length: ink.INK_COUNT }, (_, index) =>
      ink.personInkToken(index),
    );
    const named = own.filter((name) => name in tokens);
    test(`${pack} pack, ${theme}: a pack names all eight people colours or none`, () => {
      assert.ok([0, ink.INK_COUNT].includes(named.length), named.join(" "));
      if (pack === "neutral") assert.deepEqual(named, own);
    });
    if (named.length)
      test(`${pack} pack, ${theme}: its people colours clear 3:1 as a stroke and 4.5:1 as initials, and none is alike`, (t) =>
        checkInks(t, tokens, own));
    test(`${pack} pack, ${theme}: without people colours the chart tokens clear the same limits`, (t) =>
      checkInks(t, tokens, ink.INK_TOKENS[theme]));
  }

test("a hue is the same person's in both themes of the neutral pack", () => {
  const hues = ["light", "dark"].map((theme) => {
    const tokens = themeTokens(`${root}pack/neutral/theme/${theme}.css`);
    return Array.from(
      { length: ink.INK_COUNT },
      (_, index) =>
        resolved(tokens, ink.personInkToken(index)).match(/([\d.]+)\)$/)[1],
    );
  });
  assert.deepEqual(hues[0], hues[1]);
  assert.equal(new Set(hues[0]).size, ink.INK_COUNT);
});

test("a person's hand comes from the same hash and is independent of their ink", () => {
  // Pinned, so a hand never changes between browsers, sessions or releases.
  assert.deepEqual(
    ["user-42", "subject-dana", "subject-omar"].map(ink.personHand),
    ["double", "heavy", "round"],
  );
  const seen = new Map();
  const people = 6400;
  for (let i = 0; i < people; i++) {
    const id = `person-${i}`;
    const key = `${ink.inkIndex(id)} ${ink.personHand(id)}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  assert.equal(seen.size, ink.INK_COUNT * ink.HANDS.length);
  // 32 looks, 200 people each on average: none is rare, none is crowded.
  for (const [key, count] of seen)
    assert.ok(count > 100 && count < 300, `${key}: ${count}`);
});
