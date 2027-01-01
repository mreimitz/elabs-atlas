import assert from "node:assert/strict";
import test from "node:test";
import {
  BRAND_AUDIT,
  DEFAULT_BRAND_SETTINGS,
  FOLDER_SYSTEM_PUBLIC_RULE,
  OFF_BRAND_PUBLIC_RULE,
  MAX_COLOUR_VALUES,
  MAX_COLOUR_VALUE_LENGTH,
  RULE_SETTING,
  brandFacts,
  brandOf,
  brandReading,
  brandSwitch,
} from "../../server/managed/brand-mode.mjs";
import {
  brandSettingsEtag,
  effectiveBrandSettings,
} from "../../server/managed/brand-settings-services.mjs";
import { REFUSAL_RULES } from "../../server/managed/store-errors.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

/**
 * DG-610 (slice A): an asset's brand mode, the switch audit it implies, the conservative colour
 * check that decides whether a redraw is possible, and the brand settings' pure parts.
 * Fails without the change: the modules do not exist before it (import error), and each case
 * pins one rule of docs/managed-platform-contract.md, "Brand mode and Public".
 */
const TENANT = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const manifest = await sampleDesign();

test("brand mode: off and on as written, no line is on, a broken line is neither", () => {
  assert.equal(brandOf("doc", "---\ntitle: A\nbrand: off\n---\n# A\n"), "off");
  assert.equal(brandOf("doc", "---\ntitle: A\n---\n# A\n"), "on");
  assert.equal(brandOf("doc", "# No front matter\n"), "on");
  assert.equal(brandOf("doc", "---\nbrand: on\n---\n"), "on");
  // DG-610 B2, on purpose: any other value is neither. It was read as on brand before.
  assert.equal(brandOf("doc", "---\nbrand: false\n---\n"), null);
  assert.equal(brandOf("diagram", "brand: off\nnodes: []\n"), "off");
  assert.equal(brandOf("diagram", "nodes: []\n"), "on");
  assert.equal(brandOf("story", "---\nbrand: off\n---\n\n# One\n"), "off");
  // Kinds without a brand mode answer null.
  assert.equal(brandOf("theme", "brand: off\n"), null);
  assert.equal(brandOf("whiteboard", "brand: off\n"), null);
});

test("brand switch: a revision that changes the mode names its audit action", () => {
  const on = "---\ntitle: A\n---\n",
    off = "---\ntitle: A\nbrand: off\n---\n";
  assert.equal(brandSwitch("doc", on, off), BRAND_AUDIT.off);
  assert.equal(brandSwitch("doc", off, on), BRAND_AUDIT.on);
  assert.equal(brandSwitch("doc", on, on), null);
  assert.equal(brandSwitch("doc", off, off), null);
  // A new document written off brand counts as a switch from on brand.
  assert.equal(brandSwitch("doc", null, off), BRAND_AUDIT.off);
  assert.equal(brandSwitch("doc", null, on), null);
  assert.equal(brandSwitch("theme", on, off), null);
  assert.deepEqual(BRAND_AUDIT, {
    off: "document.brand-off",
    on: "document.brand-on",
  });
});

test("the brand line of a stored text has four states", () => {
  const state = (kind, text) => brandReading(kind, text)?.state;
  for (const line of ["false", "OFF", "no", "null", "[off]", '""']) {
    assert.equal(state("doc", `---\nbrand: ${line}\n---\n`), "invalid", line);
    assert.equal(
      state("story", `---\nbrand: ${line}\n---\n# A\n`),
      "invalid",
      line,
    );
    assert.equal(state("diagram", `brand: ${line}\nnodes: []\n`), "invalid");
  }
  // YAML that cannot be read says nothing about the mode, a brand line in it or not.
  for (const [kind, text] of [
    ["diagram", "brand: off\nnodes: [\n"],
    ["diagram", "- brand\n"],
    ["diagram", ""],
    ["doc", "---\nbrand: off\ntitle: [\n---\n"],
    ["doc", "---\nbrand: off\n"],
    ["story", "---\nbrand: off\ntitle: [\n---\n# A\n"],
  ])
    assert.equal(state(kind, text), "unreadable", `${kind}: ${text}`);
  // Nothing in the front matter is no line.
  assert.equal(state("doc", "---\n# a comment\n---\n# A\n"), "on");
  assert.equal(state("story", "# A\n"), "on");
  // An alias is valid in a diagram: its line counts as written.
  const aliased = "nodes:\n  - &a { id: a, title: A }\nzones: []\nx: *a\n";
  assert.equal(state("diagram", aliased), "on");
  assert.equal(state("diagram", `brand: off\n${aliased}`), "off");
  assert.equal(state("diagram", "x: &m off\nbrand: *m\n"), "off");
  assert.equal(brandReading("theme", "brand: off\n"), null);
});

test("a switch to or from a broken line: only going off brand is written", () => {
  const broken = "brand: no\n",
    on = "nodes: []\n",
    off = "brand: off\n";
  assert.equal(brandSwitch("diagram", broken, off), BRAND_AUDIT.off);
  assert.equal(brandSwitch("diagram", broken, on), null);
  assert.equal(brandSwitch("diagram", on, broken), null);
  assert.equal(brandSwitch("diagram", off, broken), null);
});

test("redraw: a colour counts by where it is drawn, by the kind", () => {
  const values = (kind, text) => [...brandFacts(kind, text).colourValues];
  // A document draws no colour written in it.
  assert.deepEqual(
    values("doc", '---\naccent: "#ff0000"\n---\n<b style="color:red">x</b>\n'),
    [],
  );
  assert.deepEqual(values("diagram", "nodes:\n  - id: a\n    fill: '#abc'\n"), [
    "#abc",
  ]);
  assert.deepEqual(values("diagram", "nodes:\n  - id: a\n"), []);
  // An illustration's own artwork is no custom colour.
  assert.deepEqual(
    values(
      "diagram",
      'kind: illustration\nelements:\n  - type: rect\n    fill: "#ff0000"\n',
    ),
    [],
  );
  // An issue reference is no colour.
  assert.deepEqual(values("story", "---\ntitle: 'Fix #12'\n---\n# A\n"), []);
});

test("Markdown code in a story draws no colour", () => {
  const b = '<b style="color:red">x</b>';
  for (const text of [
    `Write \`${b}\` there.`,
    `\`\`\`html\n${b}\n\`\`\``,
    `~~~\n${b}\n\n${b}\n~~~`,
  ])
    assert.deepEqual(bodyValues(text), [], text);
  for (const text of [
    b,
    // No span: the run is never closed, or only past a paragraph or a slide.
    `A \` and ${b}`,
    `A \`\n\n${b} \``,
    `A \`\n---\n${b} \``,
    `\`a\` ${b} \`c\``,
    `\`\`\`\ncode\n\`\`\`\n${b}`,
    // What the tag holds opens no span.
    `<i title="\`">a</i> ${b} \``,
    // The page reads single backticks only; what it may read otherwise counts.
    `Write \`\`${b}\`\` there.`,
  ])
    assert.deepEqual(bodyValues(text), ["red"], text);
});

const STORY_HEAD = "---\ntemplate: corporate\ntype: linear\ntitle: T\n---\n";
/**
 * Whether the story page reads a colour of `body` as one: its compiler reports a style it takes
 * out, or a tag outside code is drawn with one.
 */
function drawsColour(body) {
  const { presentation, diagnostics } = compilePresentation(
    STORY_HEAD + body,
    contract,
  );
  if (
    diagnostics.some(
      ({ code, message }) =>
        code === "L-103" || message === "style attribute removed.",
    )
  )
    return true;
  return (presentation?.slides ?? []).some((slide) =>
    /\sstyle="[^"]*color:\s*red/.test(
      JSON.stringify(renderSlide(slide, manifest, {}))
        .replaceAll('\\"', '"')
        .replace(/<code\b[^>]*>.*?<\/code>/gs, ""),
    ),
  );
}
const counts = (body) =>
  brandFacts("story", STORY_HEAD + body).colourValues.includes("red");

// A tag the page keeps: one it does not know goes with its colour.
const B = '<span style="color:red">x</span>',
  T = "`",
  F = "```";
for (const [name, body, drawn] of [
  ["no code", `# A\n\n${B}\n`, true],
  ["a span in a line", `# A\n\nWrite ${T}${B}${T} there.\n`, false],
  ["a closed fence", `# A\n\n${F}\n${B}\n${F}\n`, false],
  ["an unclosed fence", `# A\n\n${F}\ncode\n\n${B}\n`, null],
  [
    "a fence closed by a longer run",
    `# A\n\n${F}\ncode\n${F}${T}${T}\n\n${B}\n`,
    true,
  ],
  [
    "a longer fence closed by a shorter run",
    `# A\n\n${F}${T}\ncode\n${F}\n\n${B}\n`,
    true,
  ],
  [
    "a fence inside an HTML block",
    `# A\n\n<div>\n${F}\ncode\n${F}\n${B}\n</div>\n`,
    true,
  ],
  ["a span inside an HTML block", `# A\n\n<p>${T}${B}${T}</p>\n`, true],
  ["a run across a list item", `# A\n\n- one ${T} a\n- ${B} ${T} two\n`, null],
  ["a run across a quote line", `# A\n\n> one ${T} a\n> ${B} ${T} two\n`, null],
  [
    "a span across a slide break",
    `# A\n\none ${T} a\n\n---\n\n# C\n\n${B} ${T} two\n`,
    true,
  ],
  [
    "a closing fence with a no-break space after it",
    `# A\n\n${F}\ncode\n${F}\u00a0\n\n${B}\n\n${F}\n\n${B}\n`,
    null,
  ],
])
  for (const [ends, text] of [
    ["LF", body],
    ["CRLF", body.replaceAll("\n", "\r\n")],
  ])
    test(`a story's code, against the page: ${name}, ${ends}`, () => {
      const page = drawsColour(text);
      if (drawn !== null) assert.equal(page, drawn, "the page");
      if (page) assert.equal(counts(text), true, "drawn, and not counted");
      if (drawn !== null) assert.equal(counts(text), drawn);
    });

test("no colour the story page reads is ever taken for code: 3000 mixed texts", () => {
  let seed = 610,
    drawn = 0,
    code = 0;
  const pick = (list) =>
    list[
      (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % list.length
    ];
  const parts = [
    ...[B, B, B, T, T, T + T, F, F + T, "~~~", "\n", "\n", "\n\n", "\n\n"],
    ...["- ", "> ", "| ", " | ", "# H ", "## S ", "\n---\n", "\n|--|--|\n"],
    ...["<div>", "</div>", "<p>", "<!-- ", " -->", "a", " b ", "\r\n"],
    ...["\u00a0", "    ", "\\", '<i title="`">', "1. ", "**", `${T}${B}${T}`],
  ];
  for (let n = 0; n < 3000; n++) {
    let body = "# A\n\n";
    for (let k = 0; k < 14; k++) body += pick(parts);
    if (!body.includes(B)) continue;
    const page = drawsColour(body);
    if (page) {
      drawn++;
      assert.equal(counts(body), true, JSON.stringify(body));
    } else if (!counts(body)) code++;
  }
  // Both answers came up, so the comparison compares.
  assert.ok(drawn > 100 && code > 20, `${drawn} drawn, ${code} code`);
});

test("rules: both Public rules are 400 refusals and name their setting", () => {
  assert.equal(REFUSAL_RULES[OFF_BRAND_PUBLIC_RULE], 400);
  assert.equal(REFUSAL_RULES[FOLDER_SYSTEM_PUBLIC_RULE], 400);
  assert.deepEqual(RULE_SETTING, {
    "off-brand-public": "offBrandPublic",
    "folder-design-system-public": "folderSystemsPublic",
  });
});

test("settings: none saved reads as both off; the ETag follows the version", () => {
  assert.deepEqual(DEFAULT_BRAND_SETTINGS, {
    offBrandPublic: false,
    folderSystemsPublic: false,
  });
  assert.deepEqual(effectiveBrandSettings(null), DEFAULT_BRAND_SETTINGS);
  assert.deepEqual(
    effectiveBrandSettings({ offBrandPublic: true, folderSystemsPublic: 1 }),
    { offBrandPublic: true, folderSystemsPublic: false },
  );
  const none = brandSettingsEtag({ tenantId: TENANT, version: "0" }),
    first = brandSettingsEtag({ tenantId: TENANT, version: "1" });
  assert.match(none, /^"[A-Za-z0-9_-]{43}"$/);
  assert.notEqual(none, first);
  assert.equal(brandSettingsEtag({ tenantId: TENANT, version: "1" }), first);
  assert.throws(() => brandSettingsEtag({ tenantId: TENANT, version: "01" }));
});

test("the refusal's colour values: distinct, whole, in order, at most 20, and none exactly when there is none", () => {
  const values = (kind, text) => brandFacts(kind, text).colourValues;
  assert.deepEqual(
    values(
      "diagram",
      'brand: off\nzones:\n  - id: a\n    fill: "#FF0000"\n    titleFill: "rgb(1, 2, 3)"\n    children:\n      - { id: b, fill: "#ff0000", titleFill: "#0f0" }\n',
    ),
    ["#FF0000", "rgb(1, 2, 3)", "#0f0"],
  );
  assert.deepEqual(
    values(
      "story",
      '---\nbrand: off\naccent: "#abc"\n---\n<p style="color:#123456">a</p>\n<td bgcolor="#abcdef">b</td>\n',
    ),
    ["#abc", "#123456", "#abcdef"],
  );
  const many = Array.from(
    { length: 30 },
    (_, n) => `  - { id: n${n}, fill: "#0000${n + 10}" }`,
  );
  const first = values("diagram", `nodes:\n${many.join("\n")}\n`);
  assert.equal(first.length, MAX_COLOUR_VALUES);
  assert.equal(first[0], "#000010");
  const long = values(
    "story",
    `---\na: "rgb(${"1".repeat(400)})"\nb: "color(${"calc(1) ".repeat(60)})"\n---\n`,
  );
  assert.ok(long.length >= 1);
  for (const value of long) assert.ok(value.length <= MAX_COLOUR_VALUE_LENGTH);
  assert.equal(brandFacts("whiteboard", "a: 1\n"), null);
});

test("a document, story or diagram with a design of its own does not follow the folder's design system", () => {
  const follows = (kind, text) => brandFacts(kind, text).follows;
  assert.equal(follows("doc", "# A\n"), true);
  // Before the change a Markdown document counted as following whatever it named.
  assert.equal(follows("doc", "---\ndesign: ws/x\n---\n# A\n"), false);
  assert.equal(follows("diagram", "nodes: []\n"), true);
  assert.equal(follows("story", "---\ntitle: A\n---\n# A\n"), true);
  assert.equal(brandFacts("doc", "---\nbrand: off\n---\n").off, true);
  assert.equal(brandFacts("doc", "# A\n").off, false);
});

/** The colour values of a story's body `text`. */
const bodyValues = (text) => [
  ...brandFacts("story", `---\ntitle: A\n---\n${text}\n`).colourValues,
];

test("a colour name counts where a tag of the body takes a colour", () => {
  for (const [text, expected] of [
    ['<b style="color: red">x</b>', ["red"]],
    ["<b style='background:Navy;color:#fff'>x</b>", ["Navy", "#fff"]],
    [
      '<b style="border: 1px solid tomato; --tile: teal">x</b>',
      ["tomato", "teal"],
    ],
    [
      '<b style="background: linear-gradient(red, blue 20%)">x</b>',
      ["red", "blue"],
    ],
    ['<b style="color: var(--ink, green)">x</b>', ["green"]],
    ['<rect fill="orange" stroke = gray />', ["orange", "gray"]],
    ['<rect fill="#ff0000" stroke="rgb(1 2 3)"/>', ["#ff0000", "rgb(1 2 3)"]],
    ['<stop stop-color="gold">', ["gold"]],
    ['<td class="a" bgcolor=red>x</td>', ["red"]],
    // Part of the function's own value.
    ['<b style="color: rgb(from red r g b)">x</b>', ["rgb(from red r g b)"]],
    // In order of appearance, each once.
    [
      '<a fill="red">\n<b style="color:#00f">\n<i fill="RED" stroke="tan">',
      ["red", "#00f", "tan"],
    ],
  ])
    assert.deepEqual(bodyValues(text), expected, text);
});

test("a character reference in an attribute is read as what it stands for", () => {
  for (const [text, expected] of [
    ['<b style="color: &#35;ff0000">x</b>', ["#ff0000"]],
    ['<b style="color:&#x23;00f">x</b>', ["#00f"]],
    ['<b style="color:&num;00f">x</b>', ["#00f"]],
    ['<b style="color:&#X23;00f">x</b>', ["#00f"]],
    ['<b style="color:&#x0000000023;00f">x</b>', ["#00f"]],
    ['<b style="color:&#0000000035;00f">x</b>', ["#00f"]],
    ['<b style="color:&#X6F;range">x</b>', ["orange"]],
    // A named reference has one spelling.
    ['<b style="color:&NUM;00f">x</b>', []],
    ['<b style="color:rgb&#40;1,2,3&#41;">x</b>', ["rgb(1,2,3)"]],
    ['<b style="color:r&#101;d">x</b>', ["red"]],
    ['<b style="color:&#0;&#9999999;">x</b>', []],
  ])
    assert.deepEqual(bodyValues(text), expected, text);
});

test("prose about a colour, a word that holds one and a YAML key are no colour values", () => {
  for (const text of [
    "The red team paints it white, black or blue; green is next.",
    "Set color=red, style=red or fill=orange in the settings.",
    'Write style="color: red" or fill="red" there.',
    "If a < b and color=red > c, it is black.",
    "Section &#35;ff0000 and item &#35;12.",
    '<b class="red" title="red" id=red>red</b>',
    '<img alt="fill=red style=blue" src="red.png">',
    "<b style=\"font-family: Tan, 'Gold'; animation-name: red\">x</b>",
    '<b style="background: url(red.png) var(--red)">x</b>',
    "<b style=\"background: url('red') no-repeat /* red */\">x</b>",
    '<b style="color: transparent; background: none">x</b>',
    '<b style="color: currentColor; fill: inherit">x</b>',
    '<b style="color: var(--pr-accent)">x</b>',
    '<b style="color: redder; background: dark-red">x</b>',
    '<rect fill="none" stroke="accent"/>',
  ])
    assert.deepEqual(bodyValues(text), [], text);
  for (const [kind, text] of [
    ["diagram", '"#ff0000": team\nred: blue\nlegend:\n  "rgb(1,2,3)": a\n'],
    ["diagram", "nodes:\n  - id: red\n    label: The red one\n"],
    ["story", '---\n"#ff0000": team\ntitle: Red\n---\n# Red\n'],
  ])
    assert.deepEqual([...brandFacts(kind, text).colourValues], [], text);
});

// A text may be two million characters long and is read before anything else is asked.
const LONG = 400000;
const filled = (part) => part.repeat(Math.ceil(LONG / part.length));
for (const [name, text, expected] of [
  ["tags that never end", filled("<a "), []],
  ["values that never end", filled('<a b="'), []],
  ["values in both quotes", filled("<a b='<a b=\""), []],
  ["values that never start", filled("<a b= "), []],
  ["runs of backticks that never close", filled("` `` ``` "), []],
  [
    "runs of growing length",
    Array.from({ length: 890 }, (_, n) => "`".repeat(n + 1)).join(" "),
    [],
  ],
  ["tags and backticks", filled("<a ` "), []],
  [
    "200,000 code spans in a paragraph",
    `# A\n\n${"`a` ".repeat(200000)}<b style="color:red">x</b>`,
    ["red"],
  ],
  [
    "200,000 code spans in a heading",
    `# ${"`a` ".repeat(200000)}<b style="color:red">x</b>`,
    ["red"],
  ],
  [
    "containers nested 6,000 deep",
    `# A\n\n${":::a\n:::b\n".repeat(3000)}\`a\`\n\n<b style="color:red">x</b>`,
    ["red"],
  ],
  ["spaces in a tag", filled("<a          "), []],
  ["names in tags that never end", filled("<a style=red "), []],
  ["styles that never end", filled('<b style="/*'), []],
  ["attributes without a value", filled("<a b c d e"), []],
  ["comments that never end", `<b style="${filled("/* ")}">`, []],
  ["addresses that never end", `<b style="${filled("url( ")}">`, []],
  [
    "names between values",
    `<b style="color:${filled("#fff red ").repeat(3)}">`,
    ["#fff", "red"],
  ],
  [
    "a tag with 400,000 attributes",
    `<b${" a".repeat(LONG)} style="color:red">`,
    ["red"],
  ],
])
  test(`a long text is read in linear time: ${name}`, () => {
    const started = performance.now(),
      { colourValues } = brandFacts("story", text),
      took = performance.now() - started;
    assert.deepEqual([...colourValues], expected);
    assert.ok(took < 5000, `took ${took} ms`);
  });
