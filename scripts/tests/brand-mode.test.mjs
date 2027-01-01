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
  brandSwitch,
  colourValuesIn,
} from "../../server/managed/brand-mode.mjs";
import {
  brandSettingsEtag,
  effectiveBrandSettings,
} from "../../server/managed/brand-settings-services.mjs";
import { REFUSAL_RULES } from "../../server/managed/store-errors.mjs";

/**
 * DG-610 (slice A): an asset's brand mode, the switch audit it implies, the conservative colour
 * check that decides whether a redraw is possible, and the brand settings' pure parts.
 * Fails without the change: the modules do not exist before it (import error), and each case
 * pins one rule of docs/managed-platform-contract.md, "Brand mode and Public".
 */
const TENANT = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";

test("brand mode: front matter brand: off is off brand, anything else on brand", () => {
  assert.equal(brandOf("doc", "---\ntitle: A\nbrand: off\n---\n# A\n"), "off");
  assert.equal(brandOf("doc", "---\ntitle: A\n---\n# A\n"), "on");
  assert.equal(brandOf("doc", "# No front matter\n"), "on");
  assert.equal(brandOf("doc", "---\nbrand: on\n---\n"), "on");
  // A value other than the string off (YAML false included) is on brand.
  assert.equal(brandOf("doc", "---\nbrand: false\n---\n"), "on");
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

test("redraw: any literal colour value in the asset makes it impossible", () => {
  assert.equal(colourValuesIn("doc", "---\ntitle: A\n---\n# A\n"), null);
  assert.equal(
    colourValuesIn("doc", "---\naccent: '#ff0000'\n---\n# A\n"),
    "#ff0000",
  );
  assert.equal(
    colourValuesIn(
      "doc",
      '---\ntitle: A\n---\n<span style="color: rgb(1,2,3)">x</span>\n',
    ),
    "rgb(",
  );
  assert.equal(
    colourValuesIn("diagram", "nodes:\n  - id: a\n    fill: '#abc'\n"),
    "#abc",
  );
  assert.equal(colourValuesIn("diagram", "nodes:\n  - id: a\n"), null);
  // An issue reference is no colour.
  assert.equal(colourValuesIn("doc", "---\ntitle: Fix #12\n---\n"), null);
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
      'brand: off\nnodes:\n  - id: a\n    style: { fill: "#FF0000", stroke: "rgb(1, 2, 3)" }\n  - id: b\n    style: { fill: "#ff0000", stroke: "#0f0" }\n',
    ),
    ["#FF0000", "rgb(1, 2, 3)", "#0f0"],
  );
  assert.deepEqual(
    values(
      "doc",
      '---\nbrand: off\n---\n<p style="color:#123456">a</p>\n<td bgcolor="#abcdef">b</td>\n',
    ),
    ["#123456", "#abcdef"],
  );
  const many = Array.from(
    { length: 30 },
    (_, n) => `  - "#0000${String(n + 10)}"`,
  );
  const listed = values("diagram", `legacy:\n${many.join("\n")}\n`);
  assert.equal(listed.length, MAX_COLOUR_VALUES);
  assert.equal(listed[0], "#000010");
  const long = values(
    "diagram",
    `a: "rgb(${"1".repeat(400)})"\nb: "color(${"calc(1) ".repeat(60)})"\n`,
  );
  assert.ok(long.length >= 1);
  for (const value of long) assert.ok(value.length <= MAX_COLOUR_VALUE_LENGTH);
  // The list and the first-value detector agree on whether there is a colour at all.
  for (const [kind, text] of [
    ["doc", "---\ntitle: A\n---\n# A\n"],
    ["diagram", "nodes: []\n"],
    ["diagram", 'a: "#fff"\n'],
    ["diagram", 'a: "rgb("\n'],
    ["story", '---\ntheme: x\n---\n<b style="color: hsl(1 2% 3%)">x</b>\n'],
  ])
    assert.equal(
      values(kind, text).length === 0,
      colourValuesIn(kind, text) === null,
      text,
    );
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

/** The colour values of a document's body `text`; the first-value detector must agree. */
function bodyValues(text) {
  const whole = `---\ntitle: A\n---\n${text}\n`,
    { colourValues } = brandFacts("doc", whole);
  assert.equal(
    colourValuesIn("doc", whole) === null,
    colourValues.length === 0,
    text,
  );
  return [...colourValues];
}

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
    ["doc", '---\n"#ff0000": team\ntitle: Red\n---\n# Red\n'],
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
      { colourValues } = brandFacts("doc", text),
      took = performance.now() - started;
    assert.deepEqual([...colourValues], expected);
    assert.ok(took < 5000, `took ${took} ms`);
  });
