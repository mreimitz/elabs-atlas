/**
 * DG-SLOW: unmatched brackets, braces, close tags and wrappers must not hold the server.
 *
 * - Value labels, scene links, link text, code spans, close tags and joined wrappers are read
 *   once, whatever never closes.
 * - All answer exactly as the code they replace: a pattern is written out here as the reference,
 *   the rest is a hash made from these texts by the code of c89cb90af, before the change.
 *
 * The heading and directive line patterns have only the sameness test: what a pattern does inside
 * one match cannot be counted from outside.
 *
 * Work is counted, never timed: V8's own count of the blocks run, the characters the string
 * methods return or pass over, and the characters patterns read in vain.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-slow-scans.test.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Session } from "node:inspector/promises";
import { after, test } from "node:test";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  STYLE_ATTACKS,
  STYLE_IN_CODE,
  storyText,
} from "./helpers/story-colour-cases.mjs";

// Counting starts before the modules load, so every block of theirs is counted.
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", {
  callCount: true,
  detailed: true,
});
after(() => session.disconnect());

const { findDirectives } = await import("../../src/spec/document-formulas.mjs");
const { compilePresentation, plainText } =
  await import("../../server/managed/story-compile.mjs");
const { sanitizeHtml } = await import("../../server/managed/story-html.mjs");
const { sceneLinksOf } = await import("../../server/managed/story-links.mjs");
const { plainSlideText } =
  await import("../../server/managed/story-slide-name.mjs");
const { parsePresentation } =
  await import("../../server/managed/story-source.mjs");

const { markdownInlineText, markdownSearchFields } =
  await import("../../src/spec/markdown-search-fields.ts");

const vocabulary = {
  pattern: /^(t-|u-|ic-|pr-)[a-z0-9-]+$/,
  issued: new Set(["u-ink-accent", "u-grid-4"]),
};
const clean = (text) => sanitizeHtml(text, { vocabulary, markdown: true });
const compile = (text) => compilePresentation(text, contract, null);

/** The same numbers on every run (mulberry32). */
function seeded(seed) {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return (((value ^ (value >>> 14)) >>> 0) % below) >>> 0;
  };
}

function generated(seed, count, pieces, longest) {
  const random = seeded(seed);
  return Array.from({ length: count }, () => {
    let text = "";
    for (let piece = random(longest); piece >= 0; piece--)
      text += pieces[random(pieces.length)];
    return text;
  });
}

const sha = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const caseTexts = [...STYLE_ATTACKS, ...STYLE_IN_CODE].map(([, text]) => text);

const LINK_PIECES = [
  ..."[]()#!a.`<>*",
  " ",
  "\n",
  "](#",
  "[a](#",
  "](",
  "![",
  "==",
  "{.fragment}",
];
const linkTexts = () => [
  ...caseTexts,
  ...generated(20270103, 6000, LINK_PIECES, 30),
];

/** Scene links as they were: this pattern over each text block, code spans blanked. */
function linksByPattern(text) {
  if (/^\s*<[A-Za-z/!]/.test(text)) return [];
  const scan = text.replace(/`[^`\n]*`/g, (code) => " ".repeat(code.length));
  return [...scan.matchAll(/(?<!!)\[[^\]\n]*\]\(#([^\s)]+)\)/g)].map(
    (m) => m[1],
  );
}
const slidesOf = (text) => [
  {
    attributes: { id: "s" },
    regions: [{ nodes: [{ type: "text", lines: [{ text }] }] }],
  },
];

test("the scene links are those the pattern matched", () => {
  let found = 0;
  for (const text of linkTexts()) {
    const links = sceneLinksOf(slidesOf(text)).map((link) => link.scene);
    assert.deepEqual(links, linksByPattern(text), JSON.stringify(text));
    found += links.length;
  }
  assert.ok(found > 500, `${found} links`);
});

test("link text and tags come out of a line as the patterns took them", () => {
  for (const text of linkTexts()) {
    assert.equal(
      plainText(text),
      text
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\{\.fragment\}/g, "")
        .replace(/==|\*\*|__|`/g, "")
        .replace(/(^|\s)[*_](\S)/g, "$1$2")
        .replace(/(\S)[*_](?=\s|$|[.,;:!?])/g, "$1")
        .replace(/[ \t]+/g, " ")
        .trim(),
      JSON.stringify(text),
    );
    assert.equal(
      plainSlideText(text),
      text
        .replace(/==(.+?)==/g, "$1")
        .replace(/<[^>]*>/g, " ")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|`)/g, "")
        .replace(/^\s*(?:[-*+]\s+|#+\s+|>\s*)/, "")
        .replace(/\s+/g, " ")
        .trim(),
      JSON.stringify(text),
    );
  }
});

const VALUE_PIECES = [
  ...":[]{}\\`=\"'ab-_ ",
  ":value[",
  ":calc[",
  "name=",
  "``",
  "\n",
  "\n\n",
  "\r",
  "\u2028",
  "    ",
  "~~~",
  "```",
];
const ATTRIBUTE_PIECES = [..."ak= \"'\\-_1.{", "name", "\r", "\u2028"];

test("values and calculations are found as before", () => {
  const found = [
    ...generated(20270104, 6000, VALUE_PIECES, 40),
    ...generated(20270105, 6000, ATTRIBUTE_PIECES, 30).map(
      (inside) => `:value[a]{${inside}}`,
    ),
  ].map((text) => findDirectives(text));
  assert.equal(
    sha(found),
    "2ee40af248703f0a92cfa9e978bc69bacd66b4f8993358b0d00baa121ea6e2c3",
  );
});

const TAG_PIECES = [
  ..."\"'/x>< -_é",
  "<div>",
  "</div>",
  "<span>",
  "</span>",
  "<b>",
  "</b>",
  "</x>",
  "<br>",
  "<ul>",
  "<li>",
  "</li>",
  "</ul>",
  "<div",
  "<p",
  ' a="',
  "</",
  "div",
  "<!",
  "<!--",
  "-->",
  "\n",
];

test("the cleaner closes the elements it closed before", () => {
  const cleaned = generated(20270106, 6000, TAG_PIECES, 30).map(clean);
  assert.equal(
    sha(cleaned),
    "81a6f3fb0ff8edd39061775a368d267ec1515ff88127df383f63b3ac9e8721d4",
  );
});

/** Wrappers over several chunks: joined, not joined, and tags that end in a later chunk. */
const WRAPPERS = [
  '<div class="u-grid-4">\n\n<b>a</b>\n\n<b>b</b>\n\n</div>\n\n<b>c</b>',
  "<div>\n\n<div>\n\n</div>\n\ntext\n\n</div>",
  '<div>\n\n<b title="\n\n">x</b>\n\n</div>\n\n<b>y</b>',
  '<div><p a="\n\n<p></div>\n\n">\n\n<b>z</b>',
  "<div><!--\n\n</div>-->\n\n<b>a</b>\n\n</div>\n\n<b>b</b>",
  "<div><!--\n\n<b>a</b>\n\n--></div>\n\n<b>b</b>",
  "<di<!--\n\n-->v>\n\n<b>a</b>",
  "<div>\n\n<span>\n\n</div>\n\n<b>a</b>",
  "<div/>\n\n<b>a</b>",
];

test("wrappers join the chunks they joined before", () => {
  const compiled = [
    ...WRAPPERS,
    ...generated(
      20270107,
      3000,
      [...TAG_PIECES, "\n\n", "\n\n<b>", "\n\n</div>", "\n\n<div>", "text"],
      60,
    ).map((text) => `<div>\n${text}`),
  ].map((body) => {
    const { slides, diagnostics } = compile(storyText(body));
    return { slides, diagnostics };
  });
  assert.equal(
    sha(compiled),
    "e34e64914fde25bf8cf9230963dafa2773d921ea4595ec0642353ecf0e8345e0",
  );
});

const LINE_PIECES = [
  ...'#:{}="a.-',
  " ",
  " ",
  "  ",
  "\t",
  "{#",
  "x}",
  "{name=a}",
  "\r",
  "\u2028",
  "\u00a0",
];

test("headings and directive lines are read as before", () => {
  const lines = ["# ", "## ", "#", "::slot", "::slot ", ":::box", ":::box "];
  const parsed = generated(20270108, 8000, LINE_PIECES, 16).map((text, i) =>
    parsePresentation(storyText(`${lines[i % lines.length]}${text}`)),
  );
  assert.equal(
    sha(parsed),
    "aa1e20e7fdbd93b40ff33a5150cd4b9824f52e682719c990805043ab46b0d375",
  );
});

const SEARCH_PIECES = [
  ..."<>/ab:. \t[]()",
  "<a",
  "</",
  "<http:",
  "<https://x",
  "<MAILTO:",
  "\n",
  "\r",
  "\u00a0",
];

test("the search words keep and drop the tags they did before", () => {
  const words = generated(20270109, 8000, SEARCH_PIECES, 20).map(
    markdownInlineText,
  );
  assert.equal(
    sha(words),
    "6a100ae60e4a59e8738297751b7b6a287ebe77bab0af8e1f3266394d7492f64e",
  );
});

const SEARCH_LINE_PIECES = [
  ..."[]()!#{}|:-=\"'*_`\\<>.a1 \t",
  "![",
  "](",
  "][",
  "{#",
  "::",
  "## ",
  "title=",
  "alt",
  "---",
  "```",
  "   ",
  "\n",
  "\n",
  "\u2028",
];

test("the search fields of a document are the ones the patterns read", () => {
  const fields = generated(20270110, 8000, SEARCH_LINE_PIECES, 24).map(
    markdownSearchFields,
  );
  assert.equal(
    sha(fields),
    "64371f58a00eb145c945071aca218bbdbc3c65f2e894aa2c876f9bfc05dc8dc8",
  );
});

/** The blocks of the story modules run since this was last asked. */
async function blocksRun() {
  const { result } = await session.post("Profiler.takePreciseCoverage");
  let blocks = 0;
  for (const { url, functions } of result)
    if (
      /\/(server\/managed\/story-[a-z-]+|document-formulas|markdown-search-fields)\.(mjs|ts)$/.test(
        url,
      )
    )
      for (const { ranges } of functions)
        for (const { count } of ranges) blocks += count;
  return blocks;
}

test("a slot named again adds to its region; one without a name starts a new one", () => {
  const lines = ["{name=a}", "{name=b}", "{name=a}", "", ""]
    .flatMap((braces, i) => [`::slot${braces}`, `words ${i}`])
    .join("\n");
  const [slide] = parsePresentation(storyText(lines)).slides;
  assert.deepEqual(
    slide.regions
      .filter((region) => region.explicit)
      .map((region) => [region.name, region.nodes.length]),
    [
      ["a", 2],
      ["b", 1],
      ["", 1],
      ["", 1],
    ],
  );
});

/** The source of a pattern that searches for a link or a tag. */
const LINK_OR_TAG = /^(?:\(\?<!!\))?(?:!\\)?(\\\[|<)/;

/**
 * The work of `run`: the blocks it ran, the characters taken or passed over by string methods,
 * the entries an array search passed, and those of every try of a pattern that read to the end of
 * the text in vain (only a try which a few more characters would complete can tell).
 */
async function workOf(run) {
  const { slice, indexOf } = String.prototype;
  const { lastIndexOf } = Array.prototype;
  const { exec } = RegExp.prototype;
  const ENDS = [">", '">', ")", "a)", "](a)", "](#a)", "=1"];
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
      ENDS.some((end) => matchesAt(pattern, text + end, at))
    )
      read += text.length - at;
  };
  await blocksRun();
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
  Array.prototype.lastIndexOf = function (...args) {
    const found = lastIndexOf.apply(this, args);
    read += this.length - Math.max(found, 0);
    return found;
  };
  RegExp.prototype.exec = function (value) {
    const text = String(value);
    const { sticky, global, source } = this;
    const from = sticky || global ? this.lastIndex : 0;
    const found = exec.call(this, value);
    if (sticky && !found) tryInVain(this, text, from);
    // A search for a link or a tag tries every place one could begin.
    const first = exec.call(LINK_OR_TAG, source)?.[1];
    if (!sticky && first) {
      const end = found ? found.index : text.length;
      for (let at = from; at < end; at++)
        if (text[at] === first.at(-1)) tryInVain(this, text, at);
    }
    return found;
  };
  try {
    run();
  } finally {
    Object.assign(String.prototype, { slice, indexOf });
    Array.prototype.lastIndexOf = lastIndexOf;
    RegExp.prototype.exec = exec;
  }
  return read + (await blocksRun());
}

/** Each place, and a text of `n` repeats that cost it the square of `n`. */
const PLACES = [
  ["value labels that never close", findDirectives, (n) => ":value[".repeat(n)],
  [
    "attributes that never close",
    findDirectives,
    (n) => ":value[a]{".repeat(n),
  ],
  [
    "a long attribute word",
    findDirectives,
    (n) => `:value[a]{${"a".repeat(n)}}`,
  ],
  [
    "attribute values that never close",
    findDirectives,
    (n) => `:value[a]{${'a="\\" '.repeat(n)}}`,
  ],
  [
    "backtick runs of one length each",
    findDirectives,
    // Each run longer than the one before, so the text grows with the square of the runs.
    (n) =>
      Array.from(
        { length: Math.round(Math.sqrt(n) * 4) },
        (_, i) => `${"`".repeat(i + 1)}x`,
      ).join(""),
  ],
  [
    "close tags without their element",
    clean,
    (n) => "<div>".repeat(n) + "</span>".repeat(n),
  ],
  [
    "close tags without their element in a story",
    compile,
    (n) => storyText("<div>".repeat(n) + "</span>".repeat(n)),
  ],
  [
    "chunks of an open wrapper",
    compile,
    (n) => storyText(`<div>\n\n${"<b>x</b>\n\n".repeat(n)}`),
  ],
  [
    "paragraphs in an open wrapper",
    compile,
    (n) => storyText(`<div>\n\n${"<p>x</p>\n\n".repeat(n)}</div>`),
  ],
  [
    "chunks after a comment a wrapper never closes",
    compile,
    (n) => storyText(`<div><!--\n\n${"<p>x</p>\n\n".repeat(n)}`),
  ],
  [
    "chunks after a quoted value a wrapper never closes",
    compile,
    (n) => storyText(`<div a="\n\n${"<p>x</p>\n\n".repeat(n)}`),
  ],
  ["[ without a scene link", compile, (n) => storyText("[".repeat(n))],
  ["[a](# without its end", compile, (n) => storyText("[a](#".repeat(n))],
  [
    "[ read for the manifest",
    (text) => sceneLinksOf(slidesOf(text)),
    (n) => "[".repeat(n),
  ],
  [
    "[a](# read for the manifest",
    (text) => sceneLinksOf(slidesOf(text)),
    (n) => "[a](#".repeat(n),
  ],
  ["[ in plain text", plainText, (n) => "[".repeat(n)],
  ["![ in plain text", plainText, (n) => "![".repeat(n)],
  ["[]( in plain text", plainText, (n) => "[](".repeat(n)],
  ["< in a slide name", plainSlideText, (n) => "<".repeat(n)],
  ["[ in a slide name", plainSlideText, (n) => "[".repeat(n)],
  ["[]( in a slide name", plainSlideText, (n) => "[](".repeat(n)],
  ["< in a line for the search", markdownInlineText, (n) => "<a".repeat(n)],
  [
    "named slots in one slide",
    parsePresentation,
    (n) =>
      storyText(
        Array.from({ length: n }, (_, i) => `::slot{name=r${i}}`).join("\n"),
      ),
  ],
  ["autolinks that never close", markdownInlineText, (n) => "<http:".repeat(n)],
  ["[ in a line for the search", markdownInlineText, (n) => "[".repeat(n)],
  ["![ in a line for the search", markdownInlineText, (n) => "![".repeat(n)],
  [
    "![a]( in a line for the search",
    markdownInlineText,
    (n) => "![a](".repeat(n),
  ],
  [
    "[a]( in a line for the search",
    markdownInlineText,
    (n) => "[a](".repeat(n),
  ],
];

for (const [name, run, make] of PLACES)
  test(`four times as many ${name} are about four times the work`, async () => {
    const work = (count) => {
      const text = make(count);
      return workOf(() => run(text));
    };
    const small = await work(200);
    const large = await work(800);
    assert.ok(large < small * 8, `${small} then ${large} units of work`);
  });
