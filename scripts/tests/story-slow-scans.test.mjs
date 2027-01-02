/**
 * DG-SLOW: unmatched brackets, braces, close tags and wrappers must not hold the server.
 *
 * - Value labels, scene links, link text, code spans, close tags and joined wrappers are read
 *   once, whatever never closes.
 * - Slide embeds are followed to find a circle once for all of them, not once for each.
 * - All answer exactly as the code they replace: a pattern is written out here as the reference,
 *   the rest is a hash made from these texts by the code of c89cb90af, before the change.
 *   Circles are the exception: following an embed by the id of its slide missed some, so they are
 *   those a plain search over the slides themselves finds.
 *
 * What a pattern does inside one match cannot be counted here: story-slow-patterns.test.mjs does.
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
const { compilePresentation, plainText, presentationReferences } =
  await import("../../server/managed/story-compile.mjs");
const { loadStoryEmbeds, storyEmbedResolver } =
  await import("../../server/managed/story-embeds.mjs");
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

const documentId = (i) =>
  `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`;
const SELF = documentId(0);
const OTHER = documentId(1);
const slideEmbed = (id, n) => `::slide{ref=ws/${id} n=${n}}`;
/** A story of slides, each `[id or null, its embeds]`. */
const slidesText = (slides) =>
  storyText("").replace(/--- \{#s-a[\s\S]*$/, "") +
  slides
    .map(
      ([id, embeds]) =>
        `--- {${id ? `#${id} ` : ""}layout=title-content}\n# T\n${embeds.join("\n")}\n`,
    )
    .join("");
const storyTarget = (slides) => ({
  kind: "story",
  status: "published",
  slides,
});

/** The lines of the circular slide embeds as they were found: each followed by itself. */
function circlesFollowed(text, { self, resolve }) {
  const own = parsePresentation(text).slides.map((s) => s.attributes.id);
  const references = presentationReferences(text);
  const slideOf = (info, n) => info?.slides?.[Number(n ?? 1) - 1] ?? null;
  const cyclic = (reference, target) => {
    const seen = new Set();
    const queue = [[reference.ref, target]];
    while (queue.length) {
      const [ref, slide] = queue.pop();
      const key = `${ref}#${slide.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const embed of slide.embeds) {
        if (self !== null && embed.ref === self) {
          if (`${embed.slide}` === `${reference.slide}`) return true;
          const from = own.find((id) => id === embed.slide);
          for (const next of references.filter((r) => r.slide === from)) {
            const slide = slideOf(resolve(next.ref), next.n);
            if (slide) queue.push([next.ref, slide]);
          }
          continue;
        }
        const info = resolve(embed.ref);
        const next =
          info?.slides?.find((s) => s.id === embed.slide) ??
          slideOf(info, embed.n);
        if (next) queue.push([embed.ref, next]);
      }
    }
    return false;
  };
  return references
    .filter((reference) => {
      const info = resolve(reference.ref);
      const target = slideOf(info, reference.n);
      return info?.kind === "story" && target && cyclic(reference, target);
    })
    .map((reference) => reference.line);
}

/**
 * The lines of the circular slide embeds by what the word means: from the slide an embed names,
 * the slide the embed is on can be reached. Each slide is its story and its place in it.
 */
function circlesReached(text, others) {
  const stories = new Map([[SELF, text], ...others]);
  const embedsOf = (story) =>
    parsePresentation(stories.get(story)).slides.map((slide) =>
      slide.regions.flatMap(({ nodes }) =>
        nodes
          .filter((node) => node.name === "slide")
          .map(({ line, attributes }) => {
            const value = (key) => attributes.find((a) => a.key === key).value;
            const story = value("ref").replace(/^ws\/|#.*$/g, "");
            return { line, to: `${story} ${value("n")}` };
          }),
      ),
    );
  const ways = new Map();
  for (const story of stories.keys())
    embedsOf(story).forEach((embeds, i) =>
      ways.set(`${story} ${i + 1}`, embeds),
    );
  const reached = (from) => {
    const met = new Set([from]);
    for (const slide of met)
      for (const { to } of ways.get(slide) ?? []) met.add(to);
    return met;
  };
  return [...ways]
    .filter(([slide]) => slide.startsWith(SELF))
    .flatMap(([slide, embeds]) =>
      embeds.filter(({ to }) => reached(to).has(slide)),
    )
    .map(({ line }) => line);
}

/** What a save's compile needs of stories, read as a save reads them. */
async function loaded(text, others = [], self = SELF) {
  const stories = new Map([[SELF, text], ...others]);
  const lookup = async (id) =>
    stories.has(id)
      ? { kind: "story", status: "published", text: stories.get(id) }
      : null;
  const embeds = await loadStoryEmbeds({ text, self, lookup });
  return { text, resolver: storyEmbedResolver(embeds, text) };
}
const circlesFound = ({ text, resolver }) =>
  compilePresentation(text, contract, resolver, {
    purpose: "save",
    everyFinding: true,
  })
    .diagnostics.filter((d) => d.code === "L-302")
    .map((d) => d.range.line);

test("an embed is circular exactly when the slide it names leads back to its own", async () => {
  const random = seeded(20270111);
  // Unnamed slides, an id used twice, and the words an absent id was once taken for.
  const anyIds = [null, null, "null", "undefined", "s-a", "s-a", "s-b", "s-c"];
  let circles = 0;
  let others = 0;
  let more = 0;
  for (let round = 0; round < 1500; round++) {
    const plain = round % 2 === 0;
    const stories = 1 + random(3);
    const count = 1 + random(6);
    const fragment = () => (random(4) ? "" : `#${random(3)}`);
    const story = () =>
      slidesText(
        Array.from({ length: count }, (_, i) => [
          plain ? (random(3) ? `s-${i}` : null) : anyIds[random(anyIds.length)],
          Array.from({ length: random(4) }, () =>
            slideEmbed(
              `${documentId(random(stories + 1))}${fragment()}`,
              1 + random(count + 1),
            ),
          ),
        ]),
      );
    const text = story();
    const rest = Array.from({ length: stories }, (_, i) => [
      documentId(i + 1),
      story(),
    ]);
    const read = await loaded(text, rest);
    const found = circlesFound(read);
    assert.deepEqual(found, circlesReached(text, rest), text);
    // Following each embed by its slide's id went wrong only where an id is no name.
    const before = circlesFollowed(text, read.resolver);
    if (plain)
      assert.deepEqual(
        before.filter((line) => !found.includes(line)),
        [],
        text,
      );
    circles += found.length;
    others += presentationReferences(text).length - found.length;
    more += found.filter((line) => !before.includes(line)).length;
  }
  assert.ok(circles > 200 && others > 200, `${circles} and ${others}`);
  assert.ok(more > 20, `${more} circles that were missed before`);
});

/** The own slides (from 1) on which an embed is found circular. */
const slidesInCircles = async (slides, others) => {
  const text = slidesText(slides);
  const starts = parsePresentation(text).slides.map((slide) => slide.line);
  return circlesFound(await loaded(text, others)).map(
    (line) => starts.filter((start) => start <= line).length,
  );
};
const toSelf = (...slides) => slides.map((n) => slideEmbed(SELF, n));

test("a circle through slides without an id is found", async () => {
  // Slide 1 shows slide 2 and slide 2 shows slide 1; slide 3 shows nothing and is in no circle.
  const slides = [
    [null, toSelf(2)],
    [null, toSelf(1, 3)],
    [null, []],
  ];
  assert.deepEqual(await slidesInCircles(slides), [1, 2]);
});

test("a circle through the second of two slides with one id is found", async () => {
  // 1 shows 2, 2 shows 3 and 4, and 4 shows 1. Slides 3 and 4 share an id; 3 shows nothing.
  const slides = [
    ["s-a", toSelf(2)],
    ["s-b", toSelf(4, 3)],
    ["s-c", []],
    ["s-c", toSelf(1)],
  ];
  assert.deepEqual(await slidesInCircles(slides), [1, 2, 4]);
});

for (const word of ["null", "undefined"])
  test(`a slide without an id is not the slide whose id is the word ${word}`, async () => {
    // The named slide shows the other story, which shows the unnamed slide, which shows nothing.
    const others = [[OTHER, slidesText([["s-b", toSelf(2)]])]];
    const slides = (shown) => [
      [word, [slideEmbed(OTHER, 1)]],
      [null, shown],
    ];
    assert.deepEqual(await slidesInCircles(slides([]), others), []);
    assert.deepEqual(await slidesInCircles(slides(toSelf(1)), others), [1, 2]);
  });

test("what an unnamed slide shows is not taken for what another one shows", async () => {
  // 2 shows 1, and 1 shows 3, which shows nothing: no circle.
  const slides = [
    ["s-a", toSelf(3)],
    [null, toSelf(1)],
    [null, []],
  ];
  assert.deepEqual(await slidesInCircles(slides), []);
});

test("what one of two slides with one id shows is not taken for what the other shows", async () => {
  // The story shows the other story's second s-b, which shows nothing; its first one shows back.
  const two = [
    ["s-b", toSelf(1)],
    ["s-b", []],
  ];
  const slides = [["s-a", [slideEmbed(OTHER, 2)]]];
  const others = [[OTHER, slidesText(two)]];
  assert.deepEqual(await slidesInCircles(slides, others), []);
});

test("a new story and an embed of a slide that is not there are in no circle", async () => {
  const text = slidesText([["s-a", toSelf(1)]]);
  assert.deepEqual(circlesFound(await loaded(text, [], null)), []);
  const others = [[OTHER, slidesText([["s-b", toSelf(9)]])]];
  const gone = [["s-a", [slideEmbed(OTHER, 1), ...toSelf(9)]]];
  assert.deepEqual(await slidesInCircles(gone, others), []);
});

test("a story with a circle of unnamed slides is drawn as before", async () => {
  // Every reader compiles without a resolver; the circle is a finding of the save alone.
  const slides = [
    [null, toSelf(2)],
    [null, toSelf(1)],
  ];
  const { text, resolver } = await loaded(slidesText(slides));
  const { diagnostics, ...drawn } = compilePresentation(text, contract, null);
  assert.deepEqual(
    diagnostics.filter((d) => d.stage === "references"),
    [],
  );
  assert.deepEqual(
    drawn.tree.slides.map((slide) =>
      JSON.stringify(slide).match(/"ref":"ws\/[^"]*"/g),
    ),
    [[`"ref":"ws/${SELF}"`], [`"ref":"ws/${SELF}"`]],
  );
  // And what is saved is what would be drawn: the finding changes nothing but the list of them.
  const { diagnostics: found, ...checked } = compilePresentation(
    text,
    contract,
    resolver,
  );
  assert.equal(found.filter((d) => d.code === "L-302").length, 2);
  assert.deepEqual(
    { ...checked, sectionDiagnostics: [] },
    { ...drawn, sectionDiagnostics: [] },
  );
});

test("the id of an embedded slide is not read again for each embed", async () => {
  const charactersOfKeys = async (n) => {
    const text = slidesText([
      ["s-a", each(n, () => slideEmbed(SELF, 2))],
      [`s-${"b".repeat(n)}`, toSelf(1)],
    ]);
    const read = await loaded(text);
    let characters = 0;
    const restore = [];
    for (const [{ prototype }, names] of [
      [Map, ["get", "has", "set"]],
      [Set, ["has", "add"]],
    ])
      for (const name of names) {
        const plain = prototype[name];
        restore.push(() => (prototype[name] = plain));
        prototype[name] = function (key, ...rest) {
          if (typeof key === "string") characters += key.length;
          return plain.call(this, key, ...rest);
        };
      }
    try {
      assert.equal(circlesFound(read).length, n + 1);
    } finally {
      for (const back of restore) back();
    }
    return characters;
  };
  const small = await charactersOfKeys(200);
  const large = await charactersOfKeys(800);
  assert.ok(large < small * 8, `${small} then ${large} characters`);
});

/** Compiles own slides with the embeds `ownEmbeds(i)` beside one other story of `slides`. */
const compileEmbeds = ({ own, slides }) => {
  const text = slidesText(own.map((embeds, i) => [`s-${i + 1}`, embeds]));
  const targets = {
    [SELF]: { kind: "story", status: "published" },
    [OTHER]: storyTarget(slides),
  };
  return compilePresentation(
    text,
    contract,
    storyEmbedResolver({ self: SELF, targets }, text),
    { purpose: "save", everyFinding: true },
  ).diagnostics.filter((d) => d.code === "L-302").length;
};
const each = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));
const embedded = (id, n) => ({ documentId: id, n: `${n}` });
/** Own slides 1 to n in a circle through the last of two more, which have the id `id`. */
const ring = (n, id, more = []) => [
  ...each(n, (i) => [`s-${i}`, i < n ? toSelf(i + 1) : toSelf(n + 2, n + 1)]),
  [id, []],
  [id, [...toSelf(1), ...more]],
];

test("a chain of very many embeds does not overflow the stack", () => {
  const n = 60_000;
  const slides = (last) =>
    each(n, (i) => ({
      id: `s-${i}`,
      embeds: [i < n ? embedded(OTHER, i + 1) : last],
    }));
  const own = [[slideEmbed(OTHER, 1)]];
  assert.equal(
    compileEmbeds({ own, slides: slides(embedded(SELF, 1)) }),
    1,
    "a circle",
  );
  assert.equal(compileEmbeds({ own, slides: slides(embedded(SELF, 2)) }), 0);
});

for (const mode of ["stepping", "expand"])
  test(`stories embedded with mode=${mode} are listed without copying the list for each`, () => {
    const { values } = Array.prototype;
    const entriesRead = (n) => {
      const text = storyText(
        `::story{ref=ws/${OTHER} mode=${mode}}\n`.repeat(n),
      );
      let read = 0;
      Array.prototype[Symbol.iterator] = function () {
        read += this.length;
        return values.call(this);
      };
      try {
        compile(text);
      } finally {
        Array.prototype[Symbol.iterator] = values;
      }
      return read;
    };
    const [small, large] = [entriesRead(500), entriesRead(2000)];
    assert.ok(large < small * 8, `${small} then ${large} entries`);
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
  [
    "own slides that each embed the next",
    compileEmbeds,
    (n) => ({ own: each(n, (i) => [slideEmbed(SELF, i + 1)]), slides: [] }),
  ],
  [
    "slides that embed a slide which embeds them all",
    compileEmbeds,
    (n) => ({
      own: each(n, () => [slideEmbed(OTHER, 1)]),
      slides: [{ id: "s-b", embeds: each(n, (i) => embedded(SELF, i)) }],
    }),
  ],
  [
    "embeds that name one slide in as many ways",
    compileEmbeds,
    (n) => ({
      own: each(n, (i) => [slideEmbed(`${OTHER}#${i}`, 1)]),
      slides: [{ id: "s-b", embeds: each(n, () => embedded(SELF, 1)) }],
    }),
  ],
  [
    "slides of another story that each embed the next",
    compileEmbeds,
    (n) => ({
      own: [[slideEmbed(OTHER, 1)]],
      slides: each(n, (i) => ({
        id: `s-${i}`,
        embeds: [embedded(OTHER, i + 1)],
      })),
    }),
  ],
  [
    "slides in circles through one of two unnamed slides",
    compileEmbeds,
    (n) => ({
      own: each(n, () => [slideEmbed(OTHER, 1)]),
      slides: [
        { id: "s-b", embeds: [embedded(OTHER, 2), embedded(OTHER, 3)] },
        { id: null, embeds: [] },
        { id: null, embeds: each(n, (i) => embedded(SELF, i)) },
      ],
    }),
  ],
  [
    "slides in a circle through one of two with the same id",
    circlesFound,
    (n) => loaded(slidesText(ring(n, "s-zz"))),
  ],
  [
    "slides in a circle through one of two without an id",
    circlesFound,
    (n) => loaded(slidesText(ring(n, null))),
  ],
  [
    "slides without an id that each embed the next",
    circlesFound,
    (n) => loaded(slidesText(each(n, (i) => [null, toSelf((i % n) + 1)]))),
  ],
  [
    "slides in a circle that embeds other stories",
    circlesFound,
    (n) => {
      const more = each(5, (i) => slideEmbed(documentId(i), 1));
      const other = [
        ["s-a", [...each(n, () => slideEmbed(OTHER, 2)), ...toSelf(1)]],
        ["s-b", []],
      ];
      return loaded(
        slidesText(ring(n, "s-zz", more)),
        each(5, (i) => [documentId(i), slidesText(other)]),
      );
    },
  ],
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
    const work = async (count) => {
      const text = await make(count);
      return workOf(() => run(text));
    };
    const small = await work(200);
    const large = await work(800);
    assert.ok(large < small * 8, `${small} then ${large} units of work`);
  });
