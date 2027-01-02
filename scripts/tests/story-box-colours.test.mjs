/**
 * DG-610 (S4): a box or an element of an off-brand story takes its own text colour and background
 * with `color=` and `background-color=`.
 *
 * - Both are judged and written by the rules of a `style` in the text; on brand both are refused.
 * - The renderer draws them only on a slide the compiler allowed, and writes them from numbers.
 * - Text in such a box is measured in the box's colours; what sets its own colour is measured in it.
 * - A styled tag that a blank line closed at once colours nothing, and says so.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-box-colours.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import {
  REFERENCE_PURPOSES,
  compilePresentation,
} from "../../server/managed/story-compile.mjs";
import {
  rendererCss,
  renderSlide,
} from "../../server/managed/story-render.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import { storyText } from "./helpers/story-colour-cases.mjs";

const manifest = await sampleDesign();
const OFF = "brand: off";
const GREEN = "#1f5f32";
const SAND = "#f5f0dc";
const BOTH = `color="${GREEN}" background-color="${SAND}"`;
const PLACE = "x=10 y=10 w=40 h=30";

const compile = (body, brand = OFF, design = contract) =>
  compilePresentation(storyText(body, brand), design, null);
const draw = (result) => renderSlide(result.tree.slides[0], manifest);
const box = (attributes, body = "Words", inside = "") =>
  `:::box{#b-a ${PLACE} ${attributes}}\n${body}\n${inside}:::`;
const callout = (attributes, body = "Words") =>
  `:::callout{${attributes}}\n${body}\n:::`;
const found = (result, code) =>
  result.diagnostics.filter((d) => d.code === code);
/** The `style` of the first tag that `mark` is an attribute of, or null. */
const styleOf = (html, mark) => {
  const tag = new RegExp(`<[a-z]+[^>]*\\b${mark}[^>]*>`).exec(html)?.[0];
  assert.ok(tag, `${mark} is drawn`);
  return / style="([^"]*)"/.exec(tag)?.[1] ?? null;
};
const BOX = 'data-box="true"';
const CALLOUT = 'data-primitive="callout"';
const POSITION = "left: 10%; top: 10%; width: 40%; height: 30%;";
const LINE = storyText("", OFF).split("\n").length - 1;

test("a box and an element draw each colour alone and both, and a box keeps its place", () => {
  for (const [written, drawn] of [
    ['color="#1F5F32"', "color:#1f5f32"],
    ["background-color='rgb(245, 240, 220)'", "background-color:#f5f0dc"],
    [BOTH, "color:#1f5f32;background-color:#f5f0dc"],
    ["background-color=#f5f0dc color=#1f5f32", null],
  ]) {
    const want = drawn ?? "color:#1f5f32;background-color:#f5f0dc";
    const boxed = compile(box(written));
    assert.deepEqual(boxed.diagnostics, [], written);
    assert.equal(styleOf(draw(boxed), BOX), `${POSITION} ${want};`);
    const element = compile(callout(written));
    assert.deepEqual(element.diagnostics, [], written);
    assert.equal(styleOf(draw(element), CALLOUT), want);
  }
  assert.equal(styleOf(draw(compile(box(""))), BOX), POSITION);
  assert.equal(styleOf(draw(compile(callout(""))), CALLOUT), null);
});

test("off brand a value that is no accepted colour is refused and draws nothing", () => {
  for (const value of [
    "red",
    "#12",
    "url(x)",
    "var(--pr-accent)",
    "#f00; position: fixed",
    "#f00 !important",
    "",
    "#\uff10\uff10\uff10",
  ])
    for (const [what, text, mark, plain] of [
      [":::box", box(`color="${value}"`), BOX, POSITION],
      [":::callout", callout(`background-color="${value}"`), CALLOUT, null],
    ]) {
      const result = compile(text);
      const errors = result.diagnostics;
      assert.equal(errors.length, 1, `${what} ${value}`);
      const [{ code, severity, message, range }] = errors;
      assert.deepEqual([code, severity, range.line], ["L-103", "error", LINE]);
      const key = what === ":::box" ? "color" : "background-color";
      assert.ok(
        message.startsWith(
          `The ${key} of ${what} is removed: ${JSON.stringify(value)} is not an accepted colour. Write ${key}="#1f8f52"; a colour is `,
        ),
        message,
      );
      assert.equal(styleOf(draw(result), mark), plain);
    }
  const long = compile(box(`color="${"f".repeat(100_000)}"`));
  assert.ok(found(long, "L-103")[0].message.length < 400);
});

test("on brand both attributes are refused as a literal colour, one error each, for every check", () => {
  for (const brand of ["", "brand: on"])
    for (const purpose of REFERENCE_PURPOSES)
      for (const text of [box(BOTH), callout(BOTH)]) {
        const result = compilePresentation(
          storyText(text, brand),
          contract,
          null,
          { purpose },
        );
        // Without a brand line the front matter is one line shorter.
        const line = brand ? LINE : LINE - 1;
        assert.deepEqual(
          result.diagnostics.map((d) => [d.code, d.severity, d.range.line]),
          [
            ["L-103", "error", line],
            ["L-103", "error", line],
          ],
        );
        assert.match(
          result.diagnostics[0].message,
          /^Literal colour #1f5f32 in the color of :::(box|callout);/,
        );
        assert.doesNotMatch(draw(result), /1f5f32|f5f0dc/);
      }
});

test("any other unknown attribute, and a repeated colour, are still refused", () => {
  for (const text of [box("colour=x"), callout("colour=x")])
    assert.deepEqual(
      compile(text).diagnostics.map((d) => d.code),
      ["L-006"],
    );
  const twice = compile(box('color="#1f5f32" color="#000000"'));
  assert.ok(
    found(twice, "L-006").some((d) => /color is set twice/.test(d.message)),
  );
});

test("titles, slides and embeds take neither attribute, off brand too", () => {
  const embed = compile(`::diagram{ref=ws/diagram ${BOTH}}`);
  assert.ok(embed.diagnostics.some((d) => d.severity === "error"));
  assert.doesNotMatch(draw(embed), /1f5f32|f5f0dc/);
  const slide = compilePresentation(
    storyText("Body", OFF).replace("surface=light", `surface=light ${BOTH}`),
    contract,
    null,
  );
  assert.ok(slide.diagnostics.some((d) => d.severity === "error"));
  assert.doesNotMatch(draw(slide), /1f5f32|f5f0dc/);
});

test("the waiting screen takes no custom colours on a box", () => {
  const result = compile(
    "Body",
    `${OFF}\nwaitingScreen:\n  source: ${JSON.stringify(`--- {#s-w layout=title-content}\n# Soon\n\n${box(BOTH)}\n`)}`,
  );
  const errors = found(result, "L-103");
  assert.equal(errors.length, 2);
  for (const { message } of errors)
    assert.match(message, /^Waiting screen: .*takes no custom colours/);
});

test("the element a box names draws the text colour and lets the box's ground through", () => {
  const result = compile(
    `:::box{#b-a ${PLACE} primitive=stat value="42" label="Plants" ${BOTH}}\n:::`,
  );
  assert.deepEqual(
    result.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  const html = draw(result);
  assert.equal(
    styleOf(html, BOX),
    `${POSITION} color:#1f5f32;background-color:#f5f0dc;`,
  );
  assert.equal(
    styleOf(html, 'data-primitive="stat"'),
    "color:#1f5f32;background-color:transparent",
  );
  const leaf = (attributes, change = () => {}) => {
    const { diagnostics, tree } = compile(
      `:::box{#b-a ${PLACE} primitive=stat value="42" label="Plants" ${attributes}}\n:::`,
    );
    change(tree.slides[0]);
    return {
      errors: diagnostics.filter((d) => d.severity === "error"),
      style: styleOf(
        renderSlide(tree.slides[0], manifest),
        'data-primitive="stat"',
      ),
    };
  };
  assert.equal(leaf(`color="${GREEN}"`).style, "color:#1f5f32");
  assert.equal(
    leaf(`background-color="${SAND}"`).style,
    "background-color:transparent",
  );
  // The word is the renderer's own: an author cannot write it, nor a stored node ask for it.
  const refused = leaf('background-color="transparent"');
  assert.deepEqual(
    refused.errors.map((d) => d.code),
    ["L-103"],
  );
  assert.match(
    refused.errors[0].message,
    /"transparent" is not an accepted colour/,
  );
  assert.equal(refused.style, null);
  for (const colours of [
    { "background-color": "transparent" },
    { "background-color": SAND },
  ])
    assert.equal(
      leaf("", (slide) => {
        const named = (value) =>
          value && typeof value === "object"
            ? value.primitive
              ? value
              : Object.values(value).map(named).find(Boolean)
            : null;
        named(slide).primitive.colours = colours;
      }).style,
      null,
    );
});

test("an element inside a coloured box keeps its own colours", () => {
  const html = draw(
    compile(box(BOTH, ':::callout{color="#102030"}\nInner\n:::')),
  );
  assert.equal(
    styleOf(html, BOX),
    `${POSITION} color:#1f5f32;background-color:#f5f0dc;`,
  );
  assert.equal(styleOf(html, CALLOUT), "color:#102030");
});

/** The first node of `slide` with `colours`. */
const coloured = (value) => {
  if (!value || typeof value !== "object") return null;
  if (!Array.isArray(value) && value.colours) return value;
  for (const item of Object.values(value)) {
    const node = coloured(item);
    if (node) return node;
  }
  return null;
};

test("the renderer draws no colour on a slide without the compiler's permission", () => {
  for (const [text, mark, plain] of [
    [box(BOTH), BOX, POSITION],
    [callout(BOTH), CALLOUT, null],
  ]) {
    const [slide] = compile(text).tree.slides;
    for (const copy of [{ ...slide }, structuredClone(slide)])
      assert.equal(styleOf(renderSlide(copy, manifest), mark), plain);
  }
});

test("the renderer writes a colour from its numbers, never the text of the tree", () => {
  for (const value of [
    '#1f5f32" onclick="x',
    "#1f5f32; position: fixed",
    "url(//example.invalid)",
    "red",
    7,
    { toString: () => "#1f5f32;position:fixed" },
  ])
    for (const [text, mark, plain] of [
      [box(BOTH), BOX, POSITION],
      [callout(BOTH), CALLOUT, null],
    ]) {
      const { tree } = compile(text);
      coloured(tree.slides[0]).colours = { color: value };
      const html = renderSlide(tree.slides[0], manifest);
      assert.equal(styleOf(html, mark), plain);
      assert.doesNotMatch(html, /onclick|example\.invalid/);
    }
});

const contrast = (text) => {
  const all = found(compile(text), "L-109");
  for (const { severity } of all) assert.equal(severity, "warn");
  return all.map((d) => d.message);
};

test("text is measured in the colours of its box or element, also when only one is set", () => {
  for (const around of [box, callout]) {
    const one = (attributes, pattern) => {
      const messages = contrast(around(attributes));
      assert.equal(messages.length, 1, `${attributes}: ${messages}`);
      assert.match(messages[0], pattern);
    };
    one('color="#777777" background-color="#808080"', /#777777.*#808080/);
    one('color="#fefefe"', /#fefefe/);
    one('background-color="#101010"', /#101010/);
    assert.deepEqual(contrast(around(BOTH)), []);
    assert.deepEqual(contrast(around("")), []);
  }
});

test("the missing colour of an element comes from the box around it", () => {
  const inside = (outer, inner) => contrast(box(outer, callout(inner)));
  assert.deepEqual(
    inside('color="#ffffff" background-color="#101010"', 'color="#eeeeee"')
      .length,
    0,
  );
  const dark = inside(
    'color="#ffffff" background-color="#101010"',
    'color="#202020"',
  );
  assert.equal(dark.length, 1);
  assert.match(dark[0], /#202020.*#101010/);
});

test("text with a colour of its own is measured in it, not in the box's", () => {
  const bad = 'color="#777777" background-color="#808080"';
  for (const body of [
    '<span style="color: #000000">Words</span>',
    '<div style="color: #ffffff; background-color: #000000">Words</div>',
  ])
    assert.deepEqual(contrast(box(bad, body)), [], body);
  // A role's class wins over the box's text colour for its own words.
  const role = contrast(
    box(
      'color="#808080" background-color="#ffffff"',
      '<span class="u-ink-ink-strong">Words</span>',
    ),
  );
  assert.ok(!role.some((m) => m.includes("#808080")), role.join("\n"));
  // And words beside it stay the box's.
  assert.equal(
    contrast(box(bad, 'Beside <span style="color: #000000">Words</span>'))
      .length,
    1,
  );
});

test("one pair is told once for a box, and words an element takes from its attributes count", () => {
  const bad = 'color="#777777" background-color="#808080"';
  assert.equal(contrast(box(bad, "One\n\n## Two\n\n- three")).length, 1);
  assert.equal(
    contrast(
      `:::box{#b-a ${PLACE} primitive=stat value="42" label="Plants" ${bad}}\n:::`,
    ).length,
    1,
  );
});

// A tone that is a role with a fill is drawn as that fill; this design's stat has one without.
const plain = structuredClone(contract);
plain.primitives.find((p) => p.id === "stat").attributes.tone = {
  type: "enum",
  values: ["neutral"],
  default: "neutral",
};
const plainContrast = (body, brand = OFF) =>
  found(compile(body, brand, plain), "L-109").map((d) => d.message);
const STAT = '::stat{value="42" label="Plants"}';
const BAD = 'color="#777777" background-color="#808080"';
for (const [attributes, pattern] of [
  [BAD, /#777777.*#808080/],
  ['background-color="#101010"', /#101010/],
])
  for (const [what, body] of Object.entries({
    "a stat": box(attributes, "", `${STAT}\n`),
    "a card's title": box(
      attributes,
      "",
      ':::card{title="Plants" tone=neutral}\n:::\n',
    ),
    "the box's words and two stats": box(
      attributes,
      "Words",
      `\n${STAT}\n\n${STAT}\n`,
    ),
  }))
    test(`${what} in a box with ${attributes} is measured in the box's colours, and told once`, () => {
      const messages = plainContrast(body);
      assert.equal(messages.length, 1, messages.join("\n"));
      assert.match(messages[0], pattern);
    });

test("an element's words are not measured without custom colours, nor on its tone's own fill", () => {
  for (const brand of [OFF, ""])
    assert.deepEqual(plainContrast(box("", "Words", `\n${STAT}\n`), brand), []);
  // The stat of the sample design has the tone `accent`, which the renderer draws as a fill.
  assert.deepEqual(contrast(box(BAD, "", `${STAT}\n`)), []);
  assert.match(
    rendererCss(manifest),
    /\[data-primitive\]\[data-tone="accent"\]\s*\{[^}]*background-color: var\(--pr-accent\)/,
  );
});

test("a colour attribute the design declares keeps the design's meaning, and a hex in it is refused", () => {
  for (const type of [
    { type: "string", max: 40 },
    { type: "enum", values: ["warm", "cold"] },
  ]) {
    const own = structuredClone(contract);
    const def = own.primitives.find((p) => p.id === "callout");
    def.attributes.color = type;
    const errors = compile(callout(`color="${GREEN}"`), OFF, own).diagnostics;
    assert.ok(
      errors.some((d) => d.code === "L-103" && d.severity === "error"),
      JSON.stringify(errors),
    );
  }
});

test("a styled tag that a blank line closed at once colours nothing, and says so", () => {
  const style = `<div style="color: ${GREEN}; background-color: ${SAND}">`;
  const told = (body, brand = OFF) =>
    found(compile(body, brand), "L-103").filter((d) =>
      /colours nothing/.test(d.message),
    );
  const [only, ...rest] = told(`${style}\n\nWords\n\n</div>`);
  assert.deepEqual(rest, []);
  assert.equal(only.severity, "warn");
  assert.equal(only.range.line, LINE);
  assert.match(
    only.message,
    /:::box\{… color="#1f5f32" background-color="#f5f0dc"\}/,
  );
  assert.equal(
    told(`Before\n\n<div>\n${style}\n\nWords`)[0].range.line,
    LINE + 3,
  );
  // A directive on the next line ends the element as well: the sentence is true there too.
  const [direct, ...more] = told(`${style}\n${callout("")}`);
  assert.deepEqual(more, []);
  assert.equal(direct.range.line, LINE);
  for (const { message } of [only, direct]) {
    assert.match(message, /: the element ends right after its opening tag\./);
    assert.doesNotMatch(message, /blank line/);
  }
  for (const body of [
    `${style}\nWords\n</div>`,
    `${style}Words</div>`,
    `<div>\n\nWords\n\n</div>`,
    `\`${style}\`\n\nWords`,
    `\`\`\`\n${style}\n\`\`\`\n\nWords`,
    `<div style="color: ${GREEN}">Words <br>\n\nMore`,
  ])
    assert.deepEqual(told(body), [], body);
  // On brand the style itself is the error, and nothing else is said.
  assert.deepEqual(told(`${style}\n\nWords`, ""), []);
});

test("a long run of unfinished styled tags is read in linear time", () => {
  const started = performance.now();
  compile(
    `${`<div style="color: ${GREEN}">\n`.repeat(4000)}\n\nWords\n\n${"<".repeat(200_000)}`,
  );
  assert.ok(performance.now() - started < 5000);
});

test("without the design an accepted colour is kept and a word is left for the design to judge", () => {
  for (const text of [box(BOTH), callout(BOTH)]) {
    const result = compile(text, OFF, null);
    assert.deepEqual(found(result, "L-103"), []);
  }
  assert.equal(found(compile(box(BOTH), "", null), "L-103").length, 2);
});

test("an entrance neither drops nor overwrites the colours of a box or an element", async () => {
  const entrance = "animate=slide-up reveal=1";
  const boxed = draw(compile(box(`${BOTH} ${entrance}`)));
  assert.match(boxed, /data-animate="slide-up"/);
  assert.equal(
    styleOf(boxed, BOX),
    `${POSITION} color:#1f5f32;background-color:#f5f0dc;`,
  );
  const element = draw(compile(callout(`${BOTH} ${entrance}`)));
  assert.equal(
    styleOf(element, CALLOUT),
    "color:#1f5f32;background-color:#f5f0dc",
  );
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const { module } = await runnerImport(
    `${root}src/story-player/slide/slide-motion.ts`,
    { root, configFile: false, logLevel: "error" },
  );
  const css = module.slidePlayerCss();
  // Colours in the player's own CSS: only a diagram's story target may have one.
  const frames = css.match(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g);
  assert.ok(frames.length >= 6, `${frames.length} keyframes`);
  for (const frame of frames)
    assert.doesNotMatch(frame, /\b(?:color|background)/);
  let rules = 0;
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    rules++;
    if (/(?:^|[\s;])(?:color|background(?:-color)?)\s*:/.test(body))
      assert.match(selector, /\[data-story-role="target"\]/, selector);
  }
  assert.ok(rules > 20);
});
