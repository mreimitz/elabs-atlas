/**
 * DG-610 (S1): custom colours in a story that says `brand: off`.
 *
 * - `style` with `color` and `background-color` survives the sanitizer and the renderer when, and
 *   only when, the story's own front matter says `brand: off`; it is written in canonical form.
 * - Every written style that is not exactly that is dropped whole by both, each on its own.
 * - The permission belongs to the slide the compiler made: a stored, copied or forged slide has
 *   none. Every caller of the two cleaners is listed here, with the mode it gives.
 * - On brand, output and diagnostics are those of the base commit, by stored hashes.
 * - Text that is hard to read in a custom colour is a warning.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-custom-colours.test.mjs
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import {
  onBrandDigest,
  storyText,
  STYLE_ATTACKS,
  STYLE_IN_CODE,
} from "./helpers/story-colour-cases.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
import {
  allowSlideColours,
  sanitizeHtml,
  slideAllowsColours,
} from "../../server/managed/story-html.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const manifest = await sampleDesign();
const vocabulary = {
  pattern: /^(t-|u-|ic-|pr-)[a-z0-9-]+$/,
  issued: new Set(["u-ink-accent"]),
};
const OFF = "brand: off";
/** A real `style` attribute in markup, not the word in escaped text. */
const TAG_IN_MARKUP =
  /<[a-z][a-z0-9-]*((?:\s+[^\s"'>/=]+(?:="[^"]*")?)*)\s*>/gi;
const stylesIn = (html) =>
  [...html.matchAll(TAG_IN_MARKUP)]
    .filter((tag) =>
      [...tag[1].matchAll(/\s([^\s"'>/=]+)(?:="[^"]*")?/g)].some(
        ([, key]) => key.toLowerCase() === "style",
      ),
    )
    .map((tag) => tag[0]);

const compile = (body, brand = OFF) =>
  compilePresentation(storyText(body, brand), contract, null);
const drawn = (result) =>
  (result.tree?.slides ?? [])
    .map((slide) => renderSlide(slide, manifest))
    .join("\n");
const styleErrors = (result) =>
  result.diagnostics.filter((d) => /^The style of </.test(d.message));
const warnings = (result) =>
  result.diagnostics
    .filter((d) => d.code === "L-109" && d.severity === "warn")
    .map((d) => d.message);
const clean = (text, options = {}) =>
  sanitizeHtml(text, {
    vocabulary,
    markdown: true,
    icon: () => null,
    customColours: true,
    ...options,
  });

/** Every markdown and html node of a slide. */
function textNodes(value, out = []) {
  if (Array.isArray(value)) for (const item of value) textNodes(item, out);
  else if (value && typeof value === "object") {
    if (value.type === "markdown" || value.type === "html") out.push(value);
    for (const item of Object.values(value)) textNodes(item, out);
  }
  return out;
}
/** `text` handed to the renderer alone, on a slide the compiler allowed: no sanitizer ran on it. */
function rendererOnly(text, type = "markdown") {
  const { tree } = compile("Body");
  const node = textNodes(tree.slides[0]).find((n) => n.text === "Body");
  assert.ok(node, "the slide's body node");
  delete node.text;
  node.type = type;
  node[type === "html" ? "html" : "text"] = text;
  return renderSlide(tree.slides[0], manifest);
}

/** The design with the region `name` of `slide`'s layout drawn line by line. */
function linesDesign(slide, { name }) {
  const layout = manifest.layouts[slide.layout];
  const region = { ...layout.regions[name], type: "lines" };
  const regions = { ...layout.regions, [name]: region };
  const layouts = {
    ...manifest.layouts,
    [slide.layout]: { ...layout, regions },
  };
  return { ...manifest, layouts };
}

test("both colours are drawn off brand, in canonical form, and nothing is reported", () => {
  for (const [written, expected] of [
    ["color: #1F8F52", "color:#1f8f52"],
    ["color:#abc", "color:#aabbcc"],
    ["background-color: rgb(16, 32, 48)", "background-color:#102030"],
    ["color: rgba(0, 0, 0, 1);", "color:#000000"],
    [
      "background-color: #ffffff; color: #000000",
      "color:#000000;background-color:#ffffff",
    ],
  ]) {
    const text = `<span class="u-ink-accent" style="${written}">word</span>`;
    for (const body of [
      `Some ${text} here`,
      `- item ${text}`,
      `| A | B |\n| - | - |\n| ${text} | y |`,
      `<div class="pr-card">${text}</div>`,
    ]) {
      const result = compile(body);
      assert.deepEqual(styleErrors(result), [], body);
      assert.ok(
        drawn(result).includes(
          `<span class="u-ink-accent" style="${expected}">word</span>`,
        ),
        `${body}\n${drawn(result)}`,
      );
    }
    // Each cleaner alone.
    assert.ok(clean(text).html.includes(` style="${expected}">word`));
    assert.deepEqual(clean(text).problems, []);
    assert.ok(rendererOnly(text).includes(` style="${expected}">word`));
    assert.ok(rendererOnly(text, "html").includes(` style="${expected}">word`));
  }
});

test("the same text on brand is refused as before and draws no style", () => {
  const body = 'Some <span style="color: #1f8f52">word</span> here';
  for (const brand of ["", "brand: on"]) {
    const result = compile(body, brand);
    assert.deepEqual(stylesIn(drawn(result)), []);
    const errors = result.diagnostics.filter((d) => d.severity === "error");
    assert.deepEqual(
      [errors[0].code, errors[0].message],
      ["L-101", "style attribute removed."],
    );
    assert.ok(errors.some((d) => d.code === "L-103"));
    assert.deepEqual(styleErrors(result), []);
  }
});

test("no attack leaves a style: the whole story, the sanitizer alone, the renderer alone", () => {
  for (const [name, text] of STYLE_ATTACKS) {
    for (const body of [`Words ${text}`, text]) {
      const result = compile(body);
      assert.deepEqual(stylesIn(drawn(result)), [], `story: ${name}`);
    }
    for (const markdown of [true, false]) {
      const result = clean(text, { markdown });
      assert.ok(
        result.elements.every((element) => !element.style),
        `sanitizer: ${name}`,
      );
      assert.deepEqual(stylesIn(result.html), [], `sanitizer: ${name}`);
    }
    for (const type of ["markdown", "html"])
      assert.deepEqual(
        stylesIn(rendererOnly(text, type)),
        [],
        `renderer (${type}): ${name}`,
      );
  }
});

test("a dropped style is always reported, as an error", () => {
  const silent = STYLE_ATTACKS.filter(
    ([, text]) =>
      !compile(`Words ${text}`).diagnostics.some((d) => d.severity === "error"),
  ).map(([name]) => name);
  // The sanitizer reads no attributes of a closing tag, in either mode.
  assert.deepEqual(silent, ["a style on a closing tag"]);
});

test("a style in code is text and takes no colour, in both cleaners", () => {
  for (const [name, text] of STYLE_IN_CODE)
    assert.deepEqual(stylesIn(drawn(compile(text))), [], `story: ${name}`);
  for (const [name, text] of STYLE_IN_CODE.slice(0, -1))
    assert.deepEqual(stylesIn(rendererOnly(text)), [], `renderer: ${name}`);
  // After a run of backticks that never closes, the tag is a tag for both cleaners.
  const open = 'A ``` and <span style="color: #f00">x</span>';
  assert.equal(stylesIn(clean(open).html).length, 1);
  assert.equal(stylesIn(drawn(compile(open))).length, 1);
  // A comment removed between two backtick runs must not join them: the second one opens the code.
  const split = 'A ``<!-- -->` <span style="color: #f00">x</span> ` b';
  assert.ok(clean(split).elements.length === 0, "code for the sanitizer");
  assert.deepEqual(stylesIn(drawn(compile(split))), []);
  // The mark that stands for a tag in code opens nothing when an author writes it.
  const forged = '\ue001span style="color: #f00">x';
  for (const type of ["markdown", "html"])
    assert.doesNotMatch(rendererOnly(forged, type), /<span[^>]*>x/);
});

test("a tag that only a split into cells, items or lines makes takes no style", () => {
  // For the sanitizer, `<img … data-legend=">` is one tag and the rest is text. A pipe or a line
  // break inside its `alt` splits it for the renderer, whose next piece reads as a styled span.
  const made = (split, colour = " #f00") =>
    `<img src="asset:x" alt="a${split}<span data-legend="> b" style="color:${colour}">word`;
  for (const [name, body] of [
    ["a table cell", `| A | B |\n| - | - |\n| ${made(" | ")} |`],
    ["a list item", `- ${made("\n- ")}`],
    ["a numbered item", `1. ${made("\n2. ")}`],
    ["a formula's colour", `- ${made("\n- ", ":value[#f00]")}`],
    ["a heading", `Words ${made("\n### ")}`],
    ["a paragraph", `Words ${made("\n")}`],
    ["a paragraph after a list", `- ${made("\n")}`],
    ["a block of HTML", `<div>${made("\n")}</div>`],
  ]) {
    const html = drawn(compile(body));
    assert.match(html, /word/, name);
    assert.deepEqual(stylesIn(html), [], name);
    assert.equal(html, drawn(compile(body, "")), `${name}: as on brand`);
    if (!body.startsWith("<"))
      assert.deepEqual(stylesIn(rendererOnly(body)), [], `renderer: ${name}`);
  }
  // A heading ends its text for the sanitizer too: the next line is a text of its own, whose tag
  // the sanitizer reads and accepts. For the renderer alone it is one text, and no tag.
  const after = `### ${made("\n")}`;
  assert.equal(stylesIn(drawn(compile(after))).length, 1);
  assert.deepEqual(styleErrors(compile(after)), []);
  assert.deepEqual(stylesIn(rendererOnly(after)), []);
  // A region drawn line by line splits at every line break.
  const lined = (brand) => {
    const [slide] = compile("Body", brand).tree.slides;
    const region = slide.regions.find((r) =>
      JSON.stringify(r).includes('"Body"'),
    );
    const node = textNodes(region).find((n) => n.text === "Body");
    node.text = made("\n");
    return renderSlide(slide, linesDesign(slide, region));
  };
  assert.match(lined(OFF), /data-line="true"[^>]*><span data-legend/);
  assert.deepEqual(stylesIn(lined(OFF)), []);
  assert.equal(lined(OFF), lined(""));
});

test("an ordinary table, list and alt text draw off brand as on brand", () => {
  for (const body of [
    "| A | B |\n| :- | -: |\n| a \\| b | `c` |",
    '| A | B |\n| - | - |\n| <img src="asset:x" alt="a \\| b"> | y |',
    '| A | B |\n| - | - |\n| <img src="asset:x" alt="a | b"> | y |',
    '- one <img src="asset:x" alt="a | b < c">\n  goes on\n- **two** `<br>`',
    'Words <img src="asset:x" alt="<span> | `b`"> and 1 < 2',
    '<div class="pr-card"><img src="asset:x" alt="a | <b> c">x</div>',
  ]) {
    const html = drawn(compile(body));
    assert.equal(html, drawn(compile(body, "")), body);
    assert.doesNotMatch(html, /\ue001/, body);
  }
  // A real tag beside such an alt text keeps its colour.
  const beside = compile(
    '| A | B |\n| - | - |\n| <img src="asset:x" alt="<i>"> | <span style="color: #1f5f32">w</span> |',
  );
  assert.equal(stylesIn(drawn(beside)).length, 1);
  assert.match(drawn(beside), / alt="&lt;i&gt;"| alt="<i>"/);
});

test("a style from a formula result is refused with its own sentence", () => {
  for (const body of [
    'A :value[<span style="color:#f00">x</span>] b',
    'A <span style="color: :value[#f00]">x</span> b',
    'A <span style=":value[color:#f00]">x</span> b',
    'A :value[<span] style="color: #f00">x</span> b',
  ]) {
    const result = compile(body);
    assert.deepEqual(stylesIn(drawn(result)), [], body);
    assert.deepEqual(
      styleErrors(result).map((d) => [d.code, d.severity, d.message]),
      [
        [
          "L-103",
          "error",
          "The style of <span> is removed: it comes from a formula result. Write the style in the text itself, with no :value or :calc in the tag.",
        ],
      ],
      body,
    );
  }
  // A formula beside the tag, or inside the element, leaves the written style alone.
  const beside = compile(
    ':value[1000]{name="Net"} <span style="color: #1f5f32">:calc[{Net} * 2]</span> and :value[3]',
  );
  assert.deepEqual(styleErrors(beside), []);
  assert.match(drawn(beside), / style="color:#1f5f32">2,?000</);
  // Among many results only the tags that one touches lose their style, an empty result included.
  const good = '<span style="color: #1f5f32">g</span>';
  const bad = '<span style="color: :value[#f00]">b</span>';
  const among = compile(
    `:value[1] :value[2] ${good} :value[3]${good}:value[] ${bad} ${good} ${bad}${bad} :value[4] ${good}`,
  );
  assert.equal(styleErrors(among).length, 3);
  assert.equal(stylesIn(drawn(among)).length, 4);
});

test("each refusal names the tag, what is wrong and what to write", () => {
  const of = (tag) => styleErrors(compile(`Words ${tag}`))[0];
  const example =
    ' Write style="color: #1f8f52" or style="background-color: #1f8f52" (or both, with ";" between); a colour is #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(0-255, 0-255, 0-255) or rgba(0-255, 0-255, 0-255, 0-1).';
  for (const [tag, code, message] of [
    [
      '<span style="color: red">x</span>',
      "L-103",
      `The style of <span> is removed: "red" is not an accepted colour.${example}`,
    ],
    [
      '<span style="filter: none">x</span>',
      "L-103",
      `The style of <span> is removed: "filter" is not a property a story may set.${example}`,
    ],
    [
      '<span style="color: #f00; color: #f00">x</span>',
      "L-103",
      `The style of <span> is removed: "color" is written twice.${example}`,
    ],
    [
      '<span style="font-size: 9px">x</span>',
      "L-104",
      "The style of <span> is removed: it sets a font size or family. Use a t-… scale class.",
    ],
    [
      '<span style="color: #f00" style="color: #f00">x</span>',
      "L-103",
      "The style of <span> is removed: the tag has 2 style attributes. Write one style attribute with both colours in it.",
    ],
    [
      "<span style='color: #f00'>x</span>",
      "L-103",
      'The style of <span> is removed: the attribute is not written as style="…". Write style in lower case and its value in double quotes.',
    ],
  ]) {
    const error = of(tag);
    assert.deepEqual(
      [error?.code, error?.severity, error?.slide, error?.message],
      [code, "error", "s-a", message],
    );
  }
  // A very long value is never repeated in the message.
  const long = of(`<span style="color: #${"f".repeat(100000)}">x</span>`);
  assert.match(long.message, /the style has 100008 characters, more than 200/);
  assert.ok(long.message.length < 500);
});

test("the work is bounded: a million characters of style take linear time", () => {
  for (const make of [
    (n) => `<span style="${"color: #f00;".repeat(n / 12)}">x</span>`,
    (n) => `<span style="color: ${" ".repeat(n)}#f00">x</span>`,
    (n) => `<span style="color: rgb(${"1,".repeat(n / 2)})">x</span>`,
    (n) => `<span ${'style="color: #f00" '.repeat(n / 20)}>x</span>`,
  ]) {
    const text = make(1_000_000);
    const start = performance.now();
    const result = clean(text);
    const took = performance.now() - start;
    assert.ok(result.elements.every((element) => !element.style));
    assert.ok(took < 5000, `${Math.round(took)} ms`);
  }
  // Many short code spans, and a code span of nothing but `<`, in both cleaners.
  for (const text of ["``a`` ".repeat(333_333), `\`${"<".repeat(400_000)}\``])
    for (const [cleaner, run] of [
      ["sanitizer", () => clean(text)],
      ["renderer", () => rendererOnly(text)],
    ]) {
      const start = performance.now();
      run();
      const took = performance.now() - start;
      assert.ok(
        took < 5000,
        `${cleaner}, ${text.slice(0, 6)}: ${Math.round(took)} ms`,
      );
    }
  // As many formula results as styled tags: each tag is held against its neighbours only.
  const unit = '1 <span style="color:#111">x</span> ';
  const n = 80_000;
  const generated = Array.from({ length: n }, (_, i) => [
    i * unit.length,
    i * unit.length + 1,
  ]);
  const start = performance.now();
  const result = clean(unit.repeat(n), { generated });
  const took = performance.now() - start;
  assert.equal(result.elements.filter((element) => element.style).length, n);
  assert.ok(took < 5000, `formula results: ${Math.round(took)} ms`);
  // The reported text through the compiler, which finds the results itself.
  const body = ':value[1] <span style="color:#111">x</span> '.repeat(40_000);
  const from = performance.now();
  assert.deepEqual(styleErrors(compile(body)), []);
  const whole = performance.now() - from;
  assert.ok(whole < 5000, `the whole compile: ${Math.round(whole)} ms`);
});

test("only a readable brand: off in the front matter opens the colours", () => {
  const styled = '<span style="color: #1f5f32">word</span>';
  const count = (text) =>
    stylesIn(drawn(compilePresentation(text, contract, null))).length;
  for (const brand of [OFF, 'brand: "off"', "x: &a off\nbrand: *a"])
    assert.equal(count(storyText(styled, brand)), 1, brand);
  for (const brand of [
    "",
    "brand: on",
    "brand: Off",
    "Brand: off",
    "BRAND: off",
    'brand: "off "',
    "brand: false",
    "brand: [off]",
    "brand:",
    "brand: on\nbrand: off",
    "brand: off\nbrand: off",
    "brand: off\nBrand: off",
    "x: { brand: off }",
    "brand: off\nbroken: [",
    "# brand: off",
  ])
    assert.equal(count(storyText(styled, brand)), 0, brand);
  const on = storyText(styled);
  for (const [name, text] of [
    ["in the body", `${on}\nbrand: off\n`],
    [
      "a second block",
      on.replace("--- {#s-a", "---\nbrand: off\n---\n\n--- {#s-a"),
    ],
    ["in a note", `${on}\n:::notes\nbrand: off\n:::\n`],
    ["unclosed front matter", storyText(styled, OFF).replace("\n---\n", "\n")],
    [
      "no front matter",
      `brand: off\n\n--- {#s-a layout=title-content}\n${styled}`,
    ],
  ])
    assert.equal(count(text), 0, name);
  // A byte order mark, or a space behind the first line: the style follows what the parser read.
  for (const text of [
    `\ufeff${storyText(styled, OFF)}`,
    storyText(styled, OFF).replace("---\n", "--- \n"),
  ]) {
    const result = compilePresentation(text, contract, null);
    const read = !result.diagnostics.some((d) =>
      /no front matter/.test(d.message),
    );
    assert.equal(stylesIn(drawn(result)).length, read ? 1 : 0);
  }
});

test("a slide that did not come from the compiler of this text takes no colour", () => {
  const { tree } = compile('<span style="color: #1f5f32">word</span>');
  const [slide] = tree.slides;
  assert.equal(stylesIn(renderSlide(slide, manifest)).length, 1);
  for (const [name, other] of [
    ["stored and read back", JSON.parse(JSON.stringify(slide))],
    ["cloned", structuredClone(slide)],
    ["spread", { ...slide }],
    ["behind a prototype", Object.create(slide)],
    [
      "forged marks",
      {
        ...slide,
        brand: "off",
        customColours: true,
        colours: true,
        meta: { brand: "off" },
      },
    ],
  ]) {
    assert.equal(slideAllowsColours(other), false, name);
    assert.deepEqual(stylesIn(renderSlide(other, manifest)), [], name);
    assert.deepEqual(
      stylesIn(renderSlide(other, manifest, { customColours: true })),
      [],
      `${name}, with an option`,
    );
  }
  // The compiled slide itself carries no mark that could be stored.
  assert.doesNotMatch(JSON.stringify(slide), /brand|customColours/);
  const on = compile("Body", "").tree.slides[0];
  assert.equal(slideAllowsColours(on), false);
  for (const value of [null, undefined, "slide", 1])
    assert.equal(slideAllowsColours(value), false);
  allowSlideColours(on);
  assert.equal(slideAllowsColours(on), true);
});

test("the slides a stepped embed expands into keep the story's colours", () => {
  const body =
    '<span style="color: #1f5f32">word</span>\n\n::story{ref=ws/diagram mode=expand}';
  const resolver = {
    resolve: () => ({ stories: [{ name: "steps", steps: 2 }] }),
  };
  const { tree } = compilePresentation(
    storyText(body, OFF),
    contract,
    resolver,
  );
  for (const slide of tree.slides)
    assert.equal(slideAllowsColours(slide), true, slide.id);
  const on = compilePresentation(storyText(body), contract, resolver);
  for (const slide of on.tree.slides)
    assert.equal(slideAllowsColours(slide), false, slide.id);
  assert.ok(tree.slides.length > 1, "the embed expanded");
});

test("a missing or untrue mode means on brand for the sanitizer", () => {
  const text = '<span style="color: #1f5f32">word</span>';
  const plain = sanitizeHtml(text, { vocabulary });
  assert.deepEqual(stylesIn(plain.html), []);
  for (const customColours of [undefined, false, null, "off", "true", 1, {}])
    assert.deepEqual(sanitizeHtml(text, { vocabulary, customColours }), plain);
});

/** Each call of `name` in `source`, as written, by its balanced brackets. */
function callsOf(source, name) {
  const calls = [];
  for (const match of source.matchAll(new RegExp(`\\b${name}\\(`, "g"))) {
    if (/function\s+$/.test(source.slice(0, match.index))) continue;
    let depth = 0;
    let end = match.index + name.length;
    do {
      if (source[end] === "(") depth++;
      if (source[end] === ")") depth--;
      end++;
    } while (depth && end < source.length);
    calls.push(source.slice(match.index, end).replace(/\s+/g, " "));
  }
  return calls;
}

test("every caller of the two cleaners is known, with the mode it gives", () => {
  const files = ["server", "src", "scripts", "pack"]
    .flatMap((folder) =>
      readdirSync(`${root}${folder}`, { recursive: true }).map(
        (file) => `${folder}/${file}`,
      ),
    )
    .filter(
      (file) =>
        /\.(?:mjs|js|ts|tsx)$/.test(file) &&
        !/\.d\.m?ts$/.test(file) &&
        !/(?:^|\/)node_modules\//.test(file) &&
        !file.startsWith("scripts/tests/"),
    );
  assert.ok(files.length > 500);
  const read = (file) => readFileSync(root + file, "utf8");
  const sources = files.map((file) => [file, read(file)]);
  const using = (name) =>
    sources
      .filter(([, source]) => new RegExp(`\\b${name}\\b`).test(source))
      .map(([file]) => file)
      .sort();
  const html = "server/managed/story-html.mjs";
  const compiler = "server/managed/story-compile.mjs";
  const renderer = "server/managed/story-render.mjs";
  // A new file here must decide which mode it gives, and whether it may give one at all.
  assert.deepEqual(using("sanitizeHtml"), [compiler, html, renderer]);
  assert.deepEqual(using("rebuildHtml"), [html, renderer]);
  assert.deepEqual(using("allowSlideColours"), [compiler, html]);
  assert.deepEqual(using("slideAllowsColours"), [html, renderer]);
  assert.deepEqual(using("carrySlideColours"), [
    html,
    "src/story-editor/slides-pane.tsx",
  ]);

  const [story, ...others] = callsOf(read(compiler), "sanitizeHtml");
  assert.deepEqual(others, []);
  assert.match(story, /, customColours, /, "the story's mode");
  const [part, ...more] = callsOf(read(renderer), "sanitizeHtml");
  assert.deepEqual(more, []);
  assert.doesNotMatch(part, /customColours/, "the design's part: on brand");
  const rebuilt = callsOf(read(renderer), "rebuildHtml");
  const own = rebuilt.filter((call) =>
    /, ctx\.customColours,? ?\)$/.test(call),
  );
  assert.equal(own.length, 6, "the author's texts: the slide's mode");
  const rest = rebuilt.filter((call) => !own.includes(call));
  assert.equal(rest.length, 1);
  assert.match(
    rest[0],
    /sanitizeHtml\(partHtml/,
    "the design's part: on brand",
  );
});

test("the design's own part HTML keeps no style on a slide that takes colours", () => {
  const design = {
    ...manifest,
    parts: {
      "title-content": { html: '<span style="color: #f00">part</span>' },
    },
  };
  const { tree } = compile("Body");
  const html = renderSlide(tree.slides[0], design);
  assert.match(html, /part<\/span>/);
  assert.deepEqual(stylesIn(html), []);
});

test("the waiting screen stays on brand and says so", () => {
  const sentence =
    " The waiting screen takes no custom colours, also in a story that says brand: off.";
  const screen = (brand, words = "") =>
    compilePresentation(
      storyText(
        "Body",
        `${brand}\nwaitingScreen:\n  source: |\n    --- {#s-w layout=title-content}\n    # Soon\n\n    ${words}<span style="color: #1f5f32">word</span>`,
      ),
      contract,
      null,
    ).diagnostics.filter(
      (d) => d.code === "L-103" && d.message.startsWith("Waiting screen: "),
    );
  const off = screen(OFF);
  const on = screen("brand: on");
  assert.equal(on.length, 1);
  assert.equal(on[0].severity, "error");
  assert.ok(!on[0].message.includes(sentence));
  assert.deepEqual(
    off.map((d) => d.message),
    [on[0].message + sentence],
  );
  // Its own text cannot open the colours.
  assert.equal(screen("brand: on", "brand: off ").length, 1);
});

test("a colour in prose or a code span stays refused off brand", () => {
  const literal = (body) =>
    compile(body).diagnostics.filter(
      (d) => d.code === "L-103" && d.severity === "error",
    ).length;
  assert.equal(literal("The colour #1f8f52 is ours"), 1);
  assert.equal(literal("The colour `#1f8f52` is ours"), 1);
  assert.equal(literal('The <span style="color: #1f5f32">word</span>'), 0);
});

test("text that is hard to read in a custom colour is a warning with slide, colours and ratio", () => {
  // The sample design's light surface: ink on white.
  const of = (body) => {
    const result = compile(body);
    assert.deepEqual(
      result.diagnostics.filter((d) => d.severity === "error"),
      [],
      body,
    );
    return warnings(result);
  };
  assert.deepEqual(of('<div style="color: #1f5f32">dark</div>'), []);
  assert.deepEqual(of('<div style="color: #999">grey</div>'), [
    "Slide #s-a: text in #999999 on surface (#FFFFFF) has a contrast of 2.85:1; below 4.5:1 it is hard to read.",
  ]);
  assert.deepEqual(of('<div style="color: #fff">white</div>'), [
    "Slide #s-a: text in #ffffff on surface (#FFFFFF) cannot be read (contrast 1.00:1). Choose another colour.",
  ]);
  assert.deepEqual(of('<div style="color: rgba(0, 0, 0, 0)">none</div>'), [
    "Slide #s-a: text in #00000000 on surface (#FFFFFF) cannot be read (contrast 1.00:1). Choose another colour.",
  ]);
  // Half black on white is seen as mid grey.
  assert.match(
    of('<div style="color: rgba(0, 0, 0, 0.5)">half</div>')[0],
    /text in #00000080 on surface \(#FFFFFF\) has a contrast of (?:3\.9|4\.0)\d:1/,
  );
  // A custom ground, with the design's ink, a custom ink, and a ground around the element.
  assert.match(
    of('<div style="background-color: #545659">same</div>')[0],
    /text in ink \(#545659\) on #545659 cannot be read/,
  );
  assert.deepEqual(
    of('<div style="color: #fff; background-color: #000">both</div>'),
    [],
  );
  assert.match(
    of(
      '<div style="background-color: #000"><span style="color: #111">in</span></div>',
    )[0],
    /text in #111111 on #000000 has a contrast of 1\.11:1/,
  );
  // A fully transparent ground shows what is behind it.
  assert.deepEqual(
    of('<div style="background-color: #0000; color: #1f5f32">dark</div>'),
    [],
  );
  // A custom ground replaces a fill class's: what shows through it is the ground around the
  // element, here the white slide, and the class's white ink is left on it.
  assert.deepEqual(
    of('<div class="pr-fill-accent" style="background-color: #0000">w</div>'),
    [
      "Slide #s-a: text in ink-inverse (#FFFFFF) on surface (#FFFFFF) cannot be read (contrast 1.00:1). Choose another colour.",
    ],
  );
  assert.deepEqual(
    of(
      '<div class="pr-fill-accent" style="background-color: rgba(255, 255, 255, 0.1)">w</div>',
    ),
    [
      "Slide #s-a: text in ink-inverse (#FFFFFF) on #ffffff1a cannot be read (contrast 1.00:1). Choose another colour.",
    ],
  );
  // Inside a dark element the same ground shows the dark one, which white reads well on.
  assert.deepEqual(
    of(
      '<div class="pr-surface-dark"><div class="pr-fill-accent" style="background-color: #0000">w</div></div>',
    ),
    [],
  );
  // An element without text of its own is not measured.
  assert.deepEqual(
    of('<div style="color: #fff"><span style="color: #000">x</span></div>'),
    [],
  );
});

test("the design's own colour pairs stay errors off brand", () => {
  const pair = '<div class="pr-card pr-fill-highlight">Data pipelines</div>';
  const found = (brand) =>
    compile(pair, brand).diagnostics.filter((d) => d.code === "L-109");
  assert.ok(found("").length > 0);
  assert.ok(found("").every((d) => d.severity === "error"));
  assert.deepEqual(found(OFF), found("brand: on"));
  // A transparent ground that replaces no fill changes nothing, so the pair stays the design's.
  const behind = compile(
    '<div style="background-color: #0000" class="u-ink-muted">grey</div>',
  ).diagnostics.filter((d) => d.code === "L-109");
  assert.deepEqual(
    behind,
    compile('<div class="u-ink-muted">grey</div>').diagnostics.filter(
      (d) => d.code === "L-109",
    ),
  );
  assert.ok(behind.length > 0 && behind.every((d) => d.severity === "error"));
});

test("an embed is the same in both modes: a diagram follows its own brand line", () => {
  const body = "::diagram{ref=ws/diagram}";
  const on = compile(body, "brand: on");
  const off = compile(body, OFF);
  assert.match(JSON.stringify(off.tree.slides), /ws\/diagram/);
  assert.deepEqual(off.tree.slides, on.tree.slides);
  assert.deepEqual(off.diagnostics, on.diagnostics);
});

test("on brand nothing changed: the base commit's output, by stored hashes", async () => {
  const stored = JSON.parse(
    readFileSync(
      `${root}scripts/tests/fixtures/story-on-brand-digest.json`,
      "utf8",
    ),
  );
  const now = await onBrandDigest(new URL("../../", import.meta.url));
  assert.equal(Object.keys(stored).length, 20);
  assert.deepEqual(now, stored);
});
