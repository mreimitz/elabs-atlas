/**
 * DG-SLOW: a contrived story must not hold the server, which compiles a saved story while nobody
 * else is answered.
 *
 * - A finding's line and column are looked up, not counted from the start of the text each time.
 * - A backtick run that never closes is not searched for in the rest of the text.
 * - Both answer exactly as the code they replace, kept here as the reference.
 *
 * Work is counted (the characters the string methods return or pass over), never timed.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-compile-slow.test.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  ON_BRAND_STORIES,
  STYLE_ATTACKS,
  STYLE_IN_CODE,
  storyText,
} from "./helpers/story-colour-cases.mjs";
import {
  compilePresentation,
  lineLookup,
} from "../../server/managed/story-compile.mjs";
import {
  codeSpanEnds,
  sanitizeHtml,
  tagStartsOf,
} from "../../server/managed/story-html.mjs";

const vocabulary = {
  pattern: /^(t-|u-|ic-|pr-)[a-z0-9-]+$/,
  issued: new Set(["u-ink-accent"]),
};

/** The line lookup as it was: counted from the start of the text. */
function countedFromStart(source, offset) {
  const before = source.slice(0, offset);
  const row = (before.match(/\n/g) ?? []).length;
  return { row, column: offset - before.lastIndexOf("\n") };
}

/** The end of a code span as it was: searched for in the rest of the text. */
function searchedEnd(source, at) {
  let run = at;
  while (source[run] === "`") run++;
  const fence = source.slice(at, run);
  const close = source.indexOf(fence, run);
  return close === -1 ? run : close + fence.length;
}

/** The same numbers on every run (mulberry32). */
function seeded(seed) {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return (((value ^ (value >>> 14)) >>> 0) % below) >>> 0;
  };
}

const PIECES = [
  "x",
  " ",
  "\n",
  "<",
  ">",
  "<b>",
  "<span>",
  "</span>",
  '<span class="u-ink-accent">',
  '<span style="color: #f00">',
  '<span title="`">',
  "<script>",
  "</script>",
  "<!--",
  "-->",
];

/** Texts with many backtick runs of mixed lengths, closed and not. */
function backtickTexts(count) {
  const random = seeded(20270101);
  return Array.from({ length: count }, () => {
    const longest = 1 + random(6);
    let text = "";
    for (let piece = random(60); piece >= 0; piece--)
      text += random(2)
        ? "`".repeat(1 + random(longest))
        : PIECES[random(PIECES.length)];
    return text;
  });
}

const stories = () =>
  Promise.all(
    ON_BRAND_STORIES.map((path) =>
      readFile(new URL(`../../${path}`, import.meta.url), "utf8"),
    ),
  );

const caseTexts = [...STYLE_ATTACKS, ...STYLE_IN_CODE].map(([, text]) => text);

test("a line and column are those counted from the start of the text", async () => {
  const random = seeded(7);
  const manyFindings = [
    "<b>\n".repeat(200),
    "<b `>\r\n".repeat(200),
    "<b>a</b>".repeat(100) + "\n\n\n" + "<i>".repeat(100),
    ...Array.from({ length: 100 }, () =>
      Array.from(
        { length: random(80) },
        () => ["a", "<b>", "\n", "\r\n", "\r"][random(5)],
      ).join(""),
    ),
  ];
  const texts = [
    "",
    "\n",
    "\r\n",
    "a",
    "\na\n",
    ...(await stories()),
    ...manyFindings,
  ];
  for (const source of texts) {
    const lookUp = lineLookup(source);
    // Every offset: 0, each line break and the characters beside it, the end and past it.
    const step = source.length > 5000 ? 7 : 1;
    const offsets = new Set([0, source.length, source.length + 3]);
    for (let offset = 0; offset < source.length; offset += step)
      offsets.add(offset);
    for (const { index } of source.matchAll(/\n/g))
      for (const beside of [-1, 0, 1]) offsets.add(Math.max(0, index + beside));
    for (const offset of offsets)
      assert.deepEqual(
        lookUp(offset),
        countedFromStart(source, offset),
        `${JSON.stringify(source.slice(0, 80))} at ${offset}`,
      );
  }
});

test("findings report their own line and column", () => {
  for (const end of ["\n", "\r\n"]) {
    const body = ["one <b>x</b>", "two", " <i>", "<u>"].join(end);
    const first = storyText("BODY").split("\n").indexOf("BODY") + 1;
    const { diagnostics } = compilePresentation(
      storyText(body).replaceAll("\n", end),
      contract,
      null,
    );
    assert.deepEqual(
      diagnostics
        .filter((d) => d.code === "L-101")
        .map((d) => [d.range.line - first, d.range.column]),
      [
        [0, 5],
        [2, 2],
        [3, 1],
      ],
    );
  }
});

test("a code span ends where searching the rest of the text ends it", async () => {
  const texts = [...(await stories()), ...caseTexts, ...backtickTexts(3000)];
  for (const source of texts) {
    const endOf = codeSpanEnds(source);
    // Every backtick, also one inside a run, asked from the back as well as from the front.
    const ticks = [...source.matchAll(/`/g)].map((match) => match.index);
    for (const at of [...ticks, ...ticks.toReversed()])
      assert.equal(
        endOf(at),
        searchedEnd(source, at),
        `${JSON.stringify(source)} at ${at}`,
      );
  }
});

test("the cleaner returns for many backtick runs what it returned before", () => {
  // Made from these texts by the cleaner of 79c56524d, before the change.
  const cleaned = backtickTexts(3000).map((source) => [
    sanitizeHtml(source, { vocabulary, markdown: true }),
    sanitizeHtml(source, { vocabulary, markdown: true, customColours: true }),
    tagStartsOf(source),
  ]);
  assert.equal(
    createHash("sha256").update(JSON.stringify(cleaned)).digest("hex"),
    "2076690a97fd6a60a57a6412aa4481f03d2e810fe4b6ddd3718e02b4a6525ceb",
  );
});

/** The characters `run` takes out of strings and passes over in searching them. */
function charactersRead(run) {
  const { slice, indexOf, match } = String.prototype;
  let read = 0;
  String.prototype.slice = function (...args) {
    const part = slice.apply(this, args);
    read += part.length;
    return part;
  };
  String.prototype.indexOf = function (search, from = 0) {
    const found = indexOf.call(this, search, from);
    read += Math.max(0, (found === -1 ? this.length : found) - from);
    return found;
  };
  String.prototype.match = function (...args) {
    read += this.length;
    return match.apply(this, args);
  };
  try {
    run();
  } finally {
    Object.assign(String.prototype, { slice, indexOf, match });
  }
  return read;
}

for (const [name, tag] of [
  ["<b>", "<b>"],
  ["<b `>", "<b `>"],
  ["<b>a</b>", "<b>a</b>"],
])
  test(`four times as many ${name} are about four times the work`, () => {
    const work = (count) => {
      const text = storyText(tag.repeat(count));
      let findings = 0;
      const read = charactersRead(() => {
        findings = compilePresentation(text, contract, null).diagnostics.length;
      });
      assert.ok(findings >= count, `${findings} findings`);
      return read;
    };
    const [small, large] = [work(250), work(1000)];
    assert.ok(large < small * 8, `${small} then ${large} characters read`);
  });

test("backtick runs that never close are not searched for again", () => {
  // Each run shorter than the one before: none closes, and no length repeats.
  const source = Array.from({ length: 150 }, (_, i) =>
    "`".repeat(150 - i),
  ).join("x");
  for (const [name, run] of [
    [
      "sanitizeHtml",
      () => sanitizeHtml(source, { vocabulary, markdown: true }),
    ],
    ["tagStartsOf", () => tagStartsOf(source)],
  ]) {
    const read = charactersRead(run);
    assert.ok(
      read < source.length * 10,
      `${name} read ${read} characters of ${source.length}`,
    );
  }
});
