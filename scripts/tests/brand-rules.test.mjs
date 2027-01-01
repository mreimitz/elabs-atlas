// DG-610: the brand rules every asset kind shares (src/spec/brand-rules.mjs): the brand line's
// four states, the strict colour grammar with its canonical form, and the counted colours.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDocument } from "yaml";
import {
  brandState,
  canonicalColour,
  countedColours,
  CUSTOM_COLOUR_PATTERN,
  parseCustomColour,
  readBrand,
  STORY_STYLE_MAX,
  storyColourStyle,
  storyColourStyleProblem,
  storyStyleText,
} from "../../src/spec/brand-rules.mjs";

/** As the app reads YAML: nothing when the parser reports an error (a duplicate key is one). */
const parse = (text) => {
  const doc = parseDocument(text, { uniqueKeys: true });
  return doc.errors.length ? undefined : doc.toJS();
};

test("the brand line has four states, and only exactly off is off", () => {
  for (const [text, state] of [
    ["title: X", "on"],
    ["brand: on", "on"],
    ["brand: off", "off"],
    ['brand: "off"', "off"],
    ["a: &x off\nbrand: *x", "off"],
    ["brand: Off", "invalid"],
    ["brand: OFF", "invalid"],
    ['brand: "off "', "invalid"],
    ["brand: false", "invalid"],
    ["brand: null", "invalid"],
    ["brand:", "invalid"],
    ["brand: [off]", "invalid"],
    ["brand: { off: off }", "invalid"],
    ["Brand: off", "invalid"],
    ["brand: on\nBRAND: off", "invalid"],
    ["<<: { brand: off }", "invalid"],
    ["<<: [{ a: 1 }, { Brand: off }]\nbrand: on", "invalid"],
    ["<<: { theme: x }", "on"],
    ["brand: on\nbrand: off", "unreadable"],
    ["brand: [", "unreadable"],
    ["- brand: off", "unreadable"],
    ["off", "unreadable"],
  ])
    assert.equal(brandState(parse(text)), state, text);
  for (const data of [undefined, null, "", 0]) {
    assert.equal(brandState(data), "unreadable");
  }
  // An asset without front matter is the caller's `{}`; an inherited key is no line.
  assert.equal(brandState({}), "on");
  assert.equal(brandState(Object.create({ brand: "off" })), "on");
});

test("an invalid brand line names its key and the accepted spelling", () => {
  const found = readBrand({ brand: "OFF" });
  assert.equal(found.key, "brand");
  assert.equal(found.suggestion, "off");
  assert.match(found.message, /cannot be "OFF".*"brand: off".*"brand: on"/);
  assert.match(readBrand({ brand: null }).message, /cannot be empty/);
  assert.equal("suggestion" in readBrand({ brand: false }), false);
  assert.equal(readBrand({ Brand: "off" }).key, "Brand");
  assert.ok(readBrand({ brand: "x".repeat(5000) }).message.length < 300);
});

test("a brand value that cannot be written out is invalid, not a crash", () => {
  const loop = {};
  loop.self = loop;
  const list = [];
  list.push(list);
  for (const brand of [loop, list, 10n, [10n], { off: 10n }]) {
    const found = readBrand({ brand });
    assert.equal(found.state, "invalid");
    assert.equal(found.key, "brand");
    assert.match(found.message, /"brand: off".*"brand: on"/);
  }
});

test("a colour is read as numbers and written in one canonical form", () => {
  for (const [written, canonical] of [
    ["#f00", "#ff0000"],
    ["#F00C", "#ff0000cc"],
    ["#f00f", "#ff0000"],
    ["#1F8f52", "#1f8f52"],
    ["#1f8f5280", "#1f8f5280"],
    ["rgb(0,0,0)", "#000000"],
    ["rgb(255, 128, 9)", "#ff8009"],
    ["rgb( 1 , 2 , 3 )", "#010203"],
    ["rgba(1, 2, 3, 1)", "#010203"],
    ["rgba(1, 2, 3, 0)", "#01020300"],
    ["rgba(1, 2, 3, .5)", "#01020380"],
    ["rgba(1, 2, 3, 0.25)", "#01020340"],
  ]) {
    const colour = parseCustomColour(written);
    assert.equal(canonicalColour(colour), canonical, written);
    assert.deepEqual(parseCustomColour(canonical), colour, written);
    assert.match(written, new RegExp(CUSTOM_COLOUR_PATTERN));
  }
  assert.deepEqual(parseCustomColour("#01020304"), {
    red: 1,
    green: 2,
    blue: 3,
    alpha: 4,
  });
});

test("the canonical form is built from numbers only", () => {
  const form = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;
  for (const red of [-1, 300, 1.5, NaN, Infinity, "1;x", undefined])
    assert.match(canonicalColour({ red, green: 0, blue: 0, alpha: 255 }), form);
});

test("anything that is not exactly one accepted form is no colour", () => {
  for (const value of [
    "#fff;",
    "#fff;color:red",
    "#fff}",
    "#fff/**/",
    "/**/#fff",
    "url(#a)",
    "url(https://example.com/a.png)",
    "var(--x)",
    "#fff\n",
    "\n#fff",
    "rgb(1,\n2, 3)",
    "rgb(1,\t2, 3)",
    "red",
    "transparent",
    "currentColor",
    "#fff red",
    "rgb(1, 2, 3) url(x)",
    " #fff",
    "#fff ",
    "#ff",
    "#fffff",
    "#1234567",
    "#123456789",
    "#ggg",
    "fff",
    "rgb(256, 0, 0)",
    "rgb(-1, 0, 0)",
    "rgb(1.5, 0, 0)",
    "rgb(1e2, 0, 0)",
    "rgb(10%, 0%, 0%)",
    "rgb(1, 2)",
    "rgb(1, 2, 3, 0.5)",
    "rgba(1, 2, 3)",
    "rgba(1, 2, 3, 1.1)",
    "rgba(1, 2, 3, 50%)",
    "rgb(1 2 3)",
    "RGB(1, 2, 3)",
    "hsl(0, 100%, 50%)",
    "rgb(calc(1), 2, 3)",
    "",
    null,
    undefined,
    112233,
    ["#fff"],
    { toString: () => "#fff" },
  ])
    assert.equal(parseCustomColour(value), null, JSON.stringify(value));
});

test("the longest text a colour may have is 58 characters", () => {
  const gap = (n) => " ".repeat(n);
  const written = (n) => {
    const channel = `${gap(n)}255${gap(n)}`;
    return [
      `rgb(${channel},${channel},${channel})`,
      `rgba(${channel},${channel},${channel},${gap(n)}1.000000${gap(n)})`,
    ];
  };
  const lengths = written(4).map((value) => {
    assert.deepEqual(
      parseCustomColour(value),
      { red: 255, green: 255, blue: 255, alpha: 255 },
      value,
    );
    return value.length;
  });
  assert.deepEqual(lengths, [40, 58]);
  for (const value of [
    ...written(5),
    // One space too many at each place alone.
    ...written(4).flatMap((text) =>
      [...text.matchAll(/ {4}/g)].map(
        ({ index }) => `${text.slice(0, index)} ${text.slice(index)}`,
      ),
    ),
    `rgb(${gap(1_000_000)}1,2,3)`,
    "rgb(0001, 2, 3)",
    "rgb(01, 2, 3)",
    "rgba(1, 2, 3, 0.1234567)",
    "rgba(1, 2, 3, 00.5)",
    "rgba(1, 2, 3, 1.0000000)",
  ])
    assert.equal(parseCustomColour(value), null, value.slice(0, 80));
  // No part of the pattern repeats without an upper limit.
  assert.doesNotMatch(CUSTOM_COLOUR_PATTERN, /[*+]|,\}/);
});

test("a diagram's colours are counted by position, in order and once", () => {
  assert.deepEqual(
    countedColours(
      parse(`
title: "#111111"
documentation: "Use #222222"
styles: { s: { fill: "#333333" } }
zones:
  - id: z
    fill: red
    description: "#444444"
    children:
      - { id: a, fill: "#AAA" }
      - { id: b, fill: accent }
      - { id: c, fill: red, tone: "#555555" }
nodes:
  - { id: d, fill: "hsl(1, 2%, 3%)" }
regions:
  - titleFill: "rgb(1, 2, 3)"
    fill: "#AAA"
    children: [One, { label: T, fill: "#bbb" }]
`),
    ),
    ["red", "#AAA", "hsl(1, 2%, 3%)", "rgb(1, 2, 3)", "#bbb"],
  );
});

test("a box counts whatever the kind says; an illustration's elements and artwork do not", () => {
  const art = { svg: '<rect fill="#ff0000"/>' };
  // A v0/v1 file ignores `kind`, so its boxes are read and their colours count.
  for (const diagram of ["0", "1", "2"])
    assert.deepEqual(
      countedColours({
        diagram,
        kind: "illustration",
        nodes: [{ id: "a", fill: "#f00" }],
      }),
      ["#f00"],
    );
  assert.deepEqual(
    countedColours({
      diagram: "2",
      kind: "illustration",
      elements: [
        { type: "region", fill: "#f00", children: [{ fill: "#0f0" }] },
        { type: "card", fill: "red" },
        { type: "stack", layers: [{ fill: "#00f" }] },
      ],
      svg: art.svg,
    }),
    [],
  );
  assert.deepEqual(countedColours({ nodes: [{ id: "a", art }] }), []);
});

test("an unreadable text, a list inside itself and any depth count safely", () => {
  for (const data of [undefined, null, "#fff", ["#fff"], { nodes: "#fff" }])
    assert.deepEqual(countedColours(data), []);
  const loop = { fill: "#fff" };
  loop.children = [loop];
  assert.deepEqual(countedColours({ nodes: [loop] }), ["#fff"]);
  let deep = { fill: "#000" };
  for (let i = 0; i < 100_000; i += 1)
    deep = { children: [deep, { fill: "#222" }], titleFill: "#111" };
  assert.deepEqual(countedColours({ zones: [{ fill: "#333" }, deep] }), [
    "#333",
    "#000",
    "#222",
    "#111",
  ]);
});

test("a story element's style is read whole or not at all", () => {
  for (const [value, style, text] of [
    ["color: #ABC", { color: "#aabbcc" }, "color:#aabbcc"],
    [
      "background-color:#000000;color:rgb(1, 2, 3);",
      { "background-color": "#000000", color: "#010203" },
      "color:#010203;background-color:#000000",
    ],
  ]) {
    assert.deepEqual(storyColourStyle(value), style);
    assert.equal(storyStyleText(style), text);
    assert.equal(storyColourStyleProblem(value), null);
  }
  for (const value of [
    null,
    undefined,
    7,
    ["color: #000"],
    { toString: () => "color: #000" },
    "",
    ";",
    "color",
    "color: red",
    "Color: #000",
    "color: #000; color: #000",
    "color: #000; margin: 0",
    "color: #000;;",
    "__proto__: #000",
    "constructor: #000",
    "color: #000;".repeat(3),
    `color:${" ".repeat(STORY_STYLE_MAX)}#000`,
  ]) {
    assert.equal(storyColourStyle(value), null);
    assert.match(storyColourStyleProblem(value), / Write style="color: /);
  }
});
