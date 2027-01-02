/**
 * DG-SLOW: a story full of tags that never close must not hold the server.
 *
 * - The cleaner and the compiler no longer read the rest of the text again for each such tag.
 * - Both read exactly the tags they read before: the references are the code of ac0b3b5b9.
 *
 * Work is counted (the characters a tag pattern takes in, or provably reads in vain), never timed.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-tags-slow.test.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { storyText } from "./helpers/story-colour-cases.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { sanitizeHtml, tagStartsOf } from "../../server/managed/story-html.mjs";

const vocabulary = {
  pattern: /^(t-|u-|ic-|pr-)[a-z0-9-]+$/,
  issued: new Set(["u-ink-accent"]),
};

const sha = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** `tagStartsOf` as it was, its pattern written out. */
function startsBefore(markdown) {
  const tags =
    /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/y;
  const starts = [];
  for (let at = 0; at < markdown.length;) {
    if (markdown[at] === "`") {
      let run = at;
      while (markdown[run] === "`") run++;
      const close = markdown.indexOf(markdown.slice(at, run), run);
      at = close === -1 ? run : close + run - at;
      continue;
    }
    tags.lastIndex = at;
    const tag = tags.exec(markdown);
    if (tag) starts.push(at);
    at += tag ? tag[0].length : 1;
  }
  return starts;
}

const CHARACTERS = [..."<>/!-\"'`= \na"];

/** Every string of up to `length` of these characters, each after `prefix`. */
function* everyEnding(prefix, length) {
  yield prefix;
  if (length > 0)
    for (const character of CHARACTERS)
      yield* everyEnding(prefix + character, length - 1);
}

const PIECES = [
  ...CHARACTERS,
  "<a ",
  "<div ",
  "<div>",
  "</div>",
  "<span",
  "</span >",
  "<a-b-",
  "<!--",
  "-->",
  "<script>",
  "</script>",
  ' class="u-ink-accent"',
  ' style="color: #f00"',
  ' title="',
  " title='",
  " x=y",
  " x = ",
  " />",
  "\u00a0",
  "\r\n",
  "\n\n",
];

/** The same texts on every run (mulberry32), each of a few pieces, so that tags stay open. */
function tagTexts(count, longest) {
  let seed = 20270102;
  const random = (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return (((value ^ (value >>> 14)) >>> 0) % below) >>> 0;
  };
  return Array.from({ length: count }, () => {
    const own = Array.from(
      { length: 2 + random(9) },
      () => PIECES[random(PIECES.length)],
    );
    return Array.from(
      { length: 1 + random(longest) },
      () => own[random(own.length)],
    ).join("");
  });
}

test("the tags of cleaned Markdown start where they started before", () => {
  const short = ["", "<a", "<a a", "<a a="].flatMap((prefix) => [
    ...everyEnding(prefix, 4),
  ]);
  let tags = 0;
  for (const text of [...short, ...tagTexts(5000, 60)]) {
    const before = startsBefore(text);
    tags += before.length;
    const now = tagStartsOf(text);
    if (now.length !== before.length || now.some((at, i) => at !== before[i]))
      assert.deepEqual(now, before, JSON.stringify(text));
  }
  assert.ok(tags > 1000, `${tags} tags`);
});

test("the cleaner returns for open and closed tags what it returned before", () => {
  const cleaned = tagTexts(5000, 60).map((text) =>
    [false, true].flatMap((markdown) =>
      [false, true].map((customColours) =>
        sanitizeHtml(text, { vocabulary, markdown, customColours }),
      ),
    ),
  );
  // Made from these texts by the cleaner of ac0b3b5b9, before the change.
  assert.equal(
    sha(cleaned),
    "939090f1fb19f82f27e6460ae2a354c9f4542629c3c5bb201e219b216ac2d887",
  );
});

test("the compiler returns for open and closed tags what it returned before", () => {
  // An HTML chunk takes in the next ones while the compiler counts a tag in it as open.
  const compiled = tagTexts(3000, 30).map((text) =>
    compilePresentation(
      storyText(`<div ${text}\n\n<p>x</p>\n\n</div>\n\n<p>y</p>`),
      contract,
      null,
    ),
  );
  // Made from these texts by the compiler and cleaner of ac0b3b5b9, before the change.
  assert.equal(
    sha(compiled),
    "a2e895f725a9782ffc161c33a5999495854ac1343e6f21de73ffe1edfd455b77",
  );
});

/**
 * The characters patterns read while `run` runs: those of each match, and for a tag pattern tried
 * in vain the rest of the text, when a quote or a `>` after the text would make it match: only a
 * try that came to the end can tell. A search tries every `<` it passes.
 */
function charactersRead(run) {
  const { exec } = RegExp.prototype;
  const anchored = new Map();
  let read = 0;
  const matchesAt = (pattern, text, at) => {
    const key = String(pattern);
    if (!anchored.has(key))
      anchored.set(
        key,
        new RegExp(pattern.source, `${pattern.flags.replace(/[gy]/g, "")}y`),
      );
    anchored.get(key).lastIndex = at;
    return exec.call(anchored.get(key), text) !== null;
  };
  const tryInVain = (pattern, text, at) => {
    if (
      !matchesAt(pattern, text, at) &&
      [">", '">', "'>"].some((end) => matchesAt(pattern, text + end, at))
    )
      read += text.length - at;
  };
  RegExp.prototype.exec = function (value) {
    const text = String(value);
    const { sticky, global } = this;
    const from = sticky || global ? this.lastIndex : 0;
    const found = exec.call(this, value);
    read += found ? found[0].length : 0;
    if (sticky && !found) tryInVain(this, text, from);
    if (!sticky && this.source.startsWith("<")) {
      const end = found ? found.index : text.length;
      for (let at = from; at < end; at++)
        if (text[at] === "<") tryInVain(this, text, at);
    }
    return found;
  };
  try {
    run();
  } finally {
    RegExp.prototype.exec = exec;
  }
  return read;
}

/** Four times the text may cost about four times the work; before, it cost about sixteen times. */
function assertEvenGrowth(name, run, make) {
  const [small, large] = [100, 400].map((count) =>
    charactersRead(() => run(make(count))),
  );
  assert.ok(
    large < small * 8,
    `${name}: ${small} then ${large} characters read`,
  );
}

const OPEN_TAGS = [
  ["<a", (count) => "<a ".repeat(count)],
  ["<a and 20 spaces", (count) => `<a${" ".repeat(20)}`.repeat(count)],
  ["<a after a quote", (count) => `<a x="${"<a ".repeat(count)}`],
  ["<a with quotes in turn", (count) => `<a x=" <a y=' `.repeat(count)],
  ["<a before an equals sign", (count) => `${"<a ".repeat(count)}= >`],
];

for (const [name, make] of OPEN_TAGS)
  test(`the cleaner does not read on for each ${name}`, () => {
    for (const [reader, run] of [
      ["sanitizeHtml", (text) => sanitizeHtml(text, { vocabulary })],
      ["tagStartsOf", tagStartsOf],
    ])
      assertEvenGrowth(reader, run, make);
  });

for (const [name, make] of [
  ...OPEN_TAGS,
  ["closing tag", (count) => "</a ".repeat(count)],
  ["<a with a hyphen", (count) => "<a-".repeat(count)],
  ["<a with an open quote", (count) => '<a x="'.repeat(count)],
])
  test(`the compiler does not read on for each ${name}`, () => {
    assertEvenGrowth(
      "compilePresentation",
      (text) => compilePresentation(storyText(text), contract, null),
      make,
    );
  });
