/**
 * DG-SLOW: a long run of blanks or letters in one line of a story must not hold the server.
 *
 * The line patterns of the parser, the slide editor and the search fields each once let such a
 * run be split in two ways, and a line that does not match tried every split: the square of the
 * line, inside one match, where nothing outside can count it. So every pattern the code runs is
 * matched here a second time by a small backtracking matcher that counts its steps. It must find
 * what the engine found; a pattern it cannot read fails the test.
 *
 * Steps are counted, never timed.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-slow-patterns.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { storyText } from "./helpers/story-colour-cases.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import { markdownSearchFields } from "../../src/spec/markdown-search-fields.ts";
import { readNotes } from "../../src/story/slide-source-edit.ts";

const { exec } = RegExp.prototype;
let steps = 0;

/** One character of a pattern: a letter, an escape, a class or `.`, each asked of the engine. */
function character(source, flags) {
  const whole = new RegExp(`^(?:${source})$`, flags.replace(/[gmy]/g, ""));
  const known = new Map();
  return (char) => {
    if (!known.has(char)) known.set(char, exec.call(whole, char) !== null);
    return known.get(char);
  };
}

/**
 * `pattern` as `(text, at) => end | -1`. Every part is a function of the text, a place in it and
 * what comes next, and tries its ways in the order the language gives, as a backtracking engine.
 */
function matcher({ source, flags }) {
  let at = 0;
  const takes = (words) => {
    if (!source.startsWith(words, at)) return false;
    at += words.length;
    return true;
  };

  function choice() {
    const ways = [sequence()];
    while (takes("|")) ways.push(sequence());
    if (ways.length === 1) return ways[0];
    return {
      width: ways.every(({ width }) => width === ways[0].width)
        ? ways[0].width
        : undefined,
      run: (text, from, next) => {
        for (const way of ways) {
          const end = way.run(text, from, next);
          if (end !== -1) return end;
        }
        return -1;
      },
    };
  }

  function sequence() {
    const parts = [];
    while (at < source.length && source[at] !== "|" && source[at] !== ")")
      parts.push(repeated(part()));
    return {
      width: parts.reduce((sum, { width }) => sum + width, 0),
      run: parts.reduceRight(
        (rest, { run }) =>
          (text, from, next) =>
            run(text, from, (to) => rest(text, to, next)),
        (text, from, next) => next(from),
      ),
    };
  }

  function part() {
    const look = ["(?=", "(?!", "(?<=", "(?<!"].find(takes);
    if (look) {
      const inner = group();
      const wanted = look.endsWith("=");
      const back = look.includes("<") ? inner.width : 0;
      assert.ok(Number.isInteger(back), `cannot read ${source}`);
      return {
        width: 0,
        run: (text, from, next) => {
          const found =
            from >= back && inner.run(text, from - back, (to) => to) !== -1;
          return found === wanted ? next(from) : -1;
        },
      };
    }
    if (takes("(?:")) return group();
    if (takes("(")) {
      assert.ok(source[at] !== "?", `cannot read ${source}`);
      return group();
    }
    if (takes("^")) return edge((text, from) => from === 0, "^");
    if (takes("$")) return edge((text, from) => from === text.length, "$");
    const begin = at;
    if (source[at] === "[") {
      for (at++; source[at] !== "]"; at++) if (source[at] === "\\") at++;
      at++;
    } else if (source[at] === "\\") {
      assert.ok(!/[bBckx1-9]/.test(source[at + 1]), `cannot read ${source}`);
      at += 2;
      if (/[pP]/.test(source[at - 1])) at = source.indexOf("}", at) + 1;
      if (source[at - 1] === "u") at += 4;
    } else at++;
    const is = character(source.slice(begin, at), flags);
    return {
      width: 1,
      is,
      run: (text, from, next) => {
        steps++;
        return from < text.length && is(text[from]) ? next(from + 1) : -1;
      },
    };
  }

  function group() {
    const inner = choice();
    assert.ok(takes(")"), `cannot read ${source}`);
    return inner;
  }

  function edge(holds, sign) {
    assert.ok(!flags.includes("m"), `cannot read ${sign} in ${source}`);
    return {
      width: 0,
      run: (text, from, next) => {
        steps++;
        return holds(text, from) ? next(from) : -1;
      },
    };
  }

  function repeated(one) {
    const braces = exec.call(/^\{(\d+)(,?)(\d*)\}/, source.slice(at));
    let least, most;
    if (takes("*")) [least, most] = [0, Infinity];
    else if (takes("+")) [least, most] = [1, Infinity];
    else if (takes("?")) [least, most] = [0, 1];
    else if (braces) {
      at += braces[0].length;
      least = Number(braces[1]);
      most = braces[3] ? Number(braces[3]) : braces[2] ? Infinity : least;
    } else return one;
    const lazy = takes("?");
    const width = least === most ? one.width * least : undefined;
    // A run of one character is a loop: a call for each would overflow the stack.
    if (one.is)
      return {
        width,
        run: (text, from, next) => {
          const has = (count) => {
            steps++;
            return from + count < text.length && one.is(text[from + count]);
          };
          let count = 0;
          while (count < (lazy ? least : most) && has(count)) count++;
          if (count < least) return -1;
          for (;;) {
            steps++;
            const end = next(from + count);
            if (end !== -1) return end;
            if (lazy ? count >= most || !has(count) : count === least)
              return -1;
            count += lazy ? 1 : -1;
          }
        },
      };
    const again = (text, from, next, count) => {
      const more = () =>
        count < most
          ? one.run(text, from, (to) =>
              to === from && count >= least
                ? -1
                : again(text, to, next, count + 1),
            )
          : -1;
      if (count < least) return more();
      const end = lazy ? next(from) : more();
      if (end !== -1) return end;
      return lazy ? more() : next(from);
    };
    return { width, run: (text, from, next) => again(text, from, next, 0) };
  }

  const all = choice();
  assert.equal(at, source.length, `cannot read ${source}`);
  return (text, from) => all.run(text, from, (to) => to);
}

/** The steps of every pattern `run` matches against a text of at least `length` characters. */
function stepsOf(run, length) {
  const matchers = new Map();
  steps = 0;
  RegExp.prototype.exec = function (value) {
    const text = String(value);
    const from = this.sticky || this.global ? this.lastIndex : 0;
    const found = exec.call(this, value);
    if (text.length < length) return found;
    const key = String(this);
    if (!matchers.has(key)) matchers.set(key, matcher(this));
    const match = matchers.get(key);
    let start = from;
    let end = match(text, start);
    while (end === -1 && !this.sticky && start < text.length)
      end = match(text, ++start);
    assert.deepEqual(
      end === -1 ? null : [start, end],
      found && [found.index, found.index + found[0].length],
      `${key} on ${JSON.stringify(text.slice(0, 80))}`,
    );
    return found;
  };
  try {
    run();
  } finally {
    RegExp.prototype.exec = exec;
  }
  return steps;
}

const blanks = (n) => " \t".repeat(n / 2);

test("the counting matcher tells a pattern that splits a run in two from one that does not", () => {
  const work = (pattern, n) => stepsOf(() => pattern.exec(`a${blanks(n)}x`), n);
  const twoWays = /^a[ \t]*(b)?[ \t]*$/;
  const oneWay = /^a(?:[ \t]*(b))?[ \t]*$/;
  assert.ok(work(twoWays, 800) > work(twoWays, 200) * 12);
  assert.ok(work(oneWay, 800) < work(oneWay, 200) * 5);
});

test("an escape the counting matcher would read as the wrong length is refused", () => {
  for (const pattern of [/\x41/, /\cA/, /(a)\1/, /a\b/])
    assert.throws(() => matcher(pattern), /cannot read/, `${pattern}`);
});

/** Each line, and the reader whose pattern took the square of it. */
const LINES = [
  [
    "a container line with words after its blanks",
    (line) => parsePresentation(storyText(line)),
    (n) => `:::box${blanks(n)}x`,
  ],
  [
    "a directive line with words after its blanks",
    (line) => parsePresentation(storyText(line)),
    (n) => `::slot${blanks(n)}x`,
  ],
  [
    "a directive line the slide editor reads",
    (line) => readNotes(storyText(line), "s-a"),
    (n) => `::slot${blanks(n)}x`,
  ],
  [
    "a heading with blanks between its words",
    (line) => parsePresentation(storyText(line)),
    (n) => `# a${blanks(n)}b`,
  ],
  [
    "a heading the search reads",
    markdownSearchFields,
    (n) => `# a${blanks(n)}b`,
  ],
  [
    "an attribute without a value the search reads",
    markdownSearchFields,
    (n) => `::box{${"a".repeat(n)}}`,
  ],
  [
    "a divider with words after its blanks",
    markdownSearchFields,
    (n) => `|-${blanks(n)}x`,
  ],
];

for (const [name, run, make] of LINES)
  test(`${name}: four times as long is about four times the steps`, () => {
    const work = (n) => stepsOf(() => run(make(n)), n);
    const [small, large] = [work(200), work(800)];
    assert.ok(small > 200, `${small} steps`);
    assert.ok(large < small * 8, `${small} then ${large} steps`);
  });
