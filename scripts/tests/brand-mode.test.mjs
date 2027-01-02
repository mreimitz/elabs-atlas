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
  auditBrandSwitch,
  brandFacts,
  brandOf,
  brandReading,
  brandSwitch,
  fillColourProblems,
  OTHER_ERRORS,
  requireColoursGone,
} from "../../server/managed/brand-mode.mjs";
import {
  brandSettingsEtag,
  effectiveBrandSettings,
} from "../../server/managed/brand-settings-services.mjs";
import { importedDocument } from "../../server/managed/convert-import.mjs";
import { REFUSAL_RULES } from "../../server/managed/store-errors.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import {
  ATTRIBUTE_BEHIND_A_WORD,
  STYLE_ATTACKS,
  STYLE_IN_CODE,
  storyText,
} from "./helpers/story-colour-cases.mjs";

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

test("a refused diagram: a colour of its own is named once, anything else is only said to be there", () => {
  const yamlText =
    'nodes:\n  - id: a\n    fill: "#ff6600"\n  - id: b\n    titleFill: red\n  - id: c\n    fill: accnt\n';
  const issue = (path, line, over = {}) => ({
    path,
    code: "not-in-enum",
    message: "Use a fill name.",
    severity: "error",
    stage: "dialect",
    range: { start: { line, col: 11 } },
    ...over,
  });
  const colour = issue("nodes[0].fill", 3),
    other = issue("nodes[1].titleFill", 5),
    named = { message: "Use a fill name.", sceneId: null, line: 3 },
    more = { message: OTHER_ERRORS, sceneId: null, line: null };
  const of = (issues, errors) =>
    fillColourProblems({ yamlText, issues }, errors);
  assert.deepEqual(of([colour, other], 2), [named]);
  // Two sentences (one form is unread, say) are both told.
  assert.equal(of([colour, { ...other, message: "Other." }], 2).length, 2);
  for (const beside of [
    issue("nodes[2].fill", 7, { message: '"accnt" is no name.' }),
    issue("nodes[0].fill", 3, { stage: "dependency" }),
    issue("nodes", 1, { code: "wrong-type" }),
  ]) {
    assert.deepEqual(of([colour, beside], 2), [named, more]);
    assert.deepEqual(of([beside], 1), [], "alone it is not a colour's error");
  }
  // An error that only the refusal knows, and a warning, which is none.
  assert.deepEqual(of([colour], 2), [named, more]);
  assert.deepEqual(of([colour, { ...other, severity: "warning" }], 1), [named]);
  assert.deepEqual(fillColourProblems(null, 1), []);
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

test("the audit row of a brand switch names the revision, and nothing of the text", async () => {
  const on = "---\ntitle: Secret plan\n---\n",
    off = "---\ntitle: Secret plan\nbrand: off\n---\n";
  const rows = async (kind, before, after) => {
    const written = [];
    await auditBrandSwitch(
      { audit: { append: async (row) => void written.push(row) } },
      {
        actor: { id: "importer" },
        kind,
        before,
        after,
        document: { id: "d", version: 3, headRevisionId: "r", title: "T" },
        requestId: "req",
      },
    );
    return written;
  };
  assert.deepEqual(await rows("doc", null, off), [
    {
      actorId: "importer",
      action: "document.brand-off",
      resourceId: "d",
      resourceVersion: "3",
      requestId: "req",
      details: { revisionId: "r" },
    },
  ]);
  // On brand, unreadable, unchanged, or a kind without a mode: no row.
  for (const [kind, before, after] of [
    ["doc", null, on],
    ["doc", null, "---\nbrand: off\ntitle: [\n---\n"],
    ["doc", off, off],
    ["component", null, off],
  ])
    assert.deepEqual(await rows(kind, before, after), []);
});

test("a converted file is never off brand, whatever its own text says: its front matter is Atlas's", () => {
  const { text } = importedDocument(
    {
      markdown: "---\nbrand: off\n---\n\n# Report\n",
      pictures: [],
      sourceSha256: "0".repeat(64),
      engine: { name: "brand: off", version: "1\nbrand: off" },
      report: { pages: 1, tables: 0, figures: 0, uncertainPages: [] },
    },
    { fileName: 'a"\nbrand: off\n.pdf', assetIds: new Map() },
  );
  assert.ok(text.includes("brand: off"));
  assert.equal(brandOf("doc", text), "on");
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

/** The `style` attributes outside code that the page draws for a story text (DG-610 S2). */
const drawnStyles = (text) =>
  (compilePresentation(text, contract, null).tree?.slides ?? []).flatMap(
    (slide) => [
      ...renderSlide(slide, manifest)
        .replace(/<code\b[^>]*>.*?<\/code>/gs, "")
        .matchAll(/<[a-z][^<>]*\sstyle="(?:background-)?color:[^"]*"/gi),
    ],
  );
const storyValues = (text) => [...brandFacts("story", text).colourValues];
const waitingStory = (body, brand = "brand: off") =>
  storyText(
    "Body",
    `${brand}\nwaitingScreen:\n  source: ${JSON.stringify(`--- {#s-w layout=title-content}\n# Soon\n\n${body}\n`)}`,
  );
/** Every kind of block that draws markup in its text, around `text` (a heading shows it as text). */
const BLOCKS = {
  paragraph: (text) => `Some ${text} here`,
  list: (text) => `- item ${text}\n- two`,
  "numbered list": (text) => `1. item ${text}`,
  table: (text) => `| A | B |\n| - | - |\n| ${text} | y |`,
  card: (text) => `<div class="pr-card">${text}</div>`,
  "behind a code span": (text) => `Write \`code\` and ${text}`,
  "behind a formula": (text) => `\\\`:value[a]{n="\`"} \`${text}\``,
};

test("every style the page draws off brand is counted, in each kind of block and in the waiting screen", () => {
  const good = [
    ["color: #1F8F52", "#1F8F52"],
    ["color:#abc", "#abc"],
    ["background-color: rgb(16, 32, 48)", "rgb(16, 32, 48)"],
    ["color: rgba(0, 0, 0, 1);", "rgba(0, 0, 0, 1)"],
    ["background-color: #ffffff; color: #00000080", "#ffffff"],
  ].map(([style, value]) => [
    style,
    `<span style="${style}">word</span>`,
    value,
  ]);
  for (const [block, around] of Object.entries(BLOCKS))
    for (const [name, text, value] of good) {
      const story = storyText(around(text), "brand: off");
      assert.ok(drawnStyles(story).length > 0, `${block}, drawn: ${name}`);
      assert.ok(storyValues(story).includes(value), `${block}: ${name}`);
      assert.ok(
        storyValues(waitingStory(around(text))).includes(value),
        `waiting screen, ${block}: ${name}`,
      );
    }
  // What the page refuses or shows as code: were one drawn, it would have to count.
  for (const [block, around] of Object.entries(BLOCKS))
    for (const [name, text] of [...STYLE_ATTACKS, ...STYLE_IN_CODE]) {
      const story = storyText(around(text), "brand: off");
      if (drawnStyles(story).length)
        assert.ok(storyValues(story).length > 0, `${block}: ${name}`);
    }
});

test("quotes in code and a formula's result hide no drawn colour", () => {
  const red = '<span style="color: #f00">x</span>';
  for (const body of [
    // What looks like one quoted value from the code on holds the attribute that is drawn.
    `\`\` color=" <x y=' \`\` ${red} don' >`,
    // On the page the formula's result stands in the place of a text that holds a backtick.
    `\\\`:value[a]{n="\`"} \`${red}\``,
  ]) {
    const story = storyText(body, "brand: off");
    assert.equal(drawnStyles(story).length, 1, body);
    assert.deepEqual(storyValues(story), ["#f00"], body);
  }
});

test("front matter: what counts is what the story compiler refuses, and a nested number does not", () => {
  const refusedKeys = (text) =>
    compilePresentation(text, contract, null).diagnostics.flatMap(
      ({ code, message }) =>
        code === "L-103"
          ? (/^Literal colour in front matter (.*)\.$/.exec(message)?.[1] ?? [])
          : [],
    );
  for (const [line, expected] of [
    ["subtitle: '#ff6600'", ["#ff6600"]],
    ["accent: 'rgb(1, 2, 3)'", ["rgb(1, 2, 3)"]],
    ["subtitle: 'Ticket #1234'", ["#1234"]],
    ["subtitle: 'Ticket #12'", []],
    ["tags: ['#ff6600']", []],
    ["extra:\n  title: 'Ticket #1234'\n  deep: { more: '#ff6600' }", []],
    ["story:\n  scenes:\n    - { id: s-a, title: 'Ticket #1234' }", []],
    ["accent: 1234", []],
    ["a: &x '#ff6600'\nb: [*x]", null],
  ]) {
    const text = storyText("Body", line),
      values = storyValues(text);
    if (expected) assert.deepEqual(values, expected, line);
    assert.equal(values.length > 0, refusedKeys(text).length > 0, line);
  }
});

test("the waiting screen counts as a slide body does", () => {
  for (const [body, expected] of [
    ['<span style="color: #1f5f32">x</span>', ["#1f5f32"]],
    ['<b style="color:red">x</b>', ["red"]],
    ['<b style="color:&#35;abc">x</b>', ["#abc"]],
    ["Ticket #1234", []],
    ['Write `<b style="color:#abc">x</b>` there', []],
    ['```\n<b style="color:#abc">x</b>\n```', []],
  ])
    assert.deepEqual(storyValues(waitingStory(body)), expected, body);
  // The front matter, then the waiting screen, then the body.
  const all = waitingStory('<b style="color:#222222">x</b>')
    .replace("title: Colours", 'title: "#111111"')
    .replace("\nBody\n", '\n<b style="color:#333333">x</b>\n');
  assert.deepEqual(storyValues(all), ["#111111", "#222222", "#333333"]);
  // A source that is no text, or a screen that is none, is nothing to read.
  for (const screen of ["x", "[a]", "{ source: 3 }", "{ source: null }"])
    assert.deepEqual(
      storyValues(storyText("Body", `waitingScreen: ${screen}`)),
      [],
    );
});

test("no style the page draws off brand goes uncounted: 3000 mixed texts", () => {
  let seed = 6102,
    drawn = 0;
  const pick = (list) =>
    list[
      (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % list.length
    ];
  const red = '<span style="color: #f00">x</span>';
  const parts = [
    ...[red, red, red, "`", "`", "``", "```", '"', "'", "<x y='", ' color="'],
    ...[" style='", ':value[a]{n="`"}', ":calc[1+1]", "\n", "\n\n", "- "],
    ...["| ", " | ", "<div>", "</div>", "<!-- ", " -->", " a ", ">", "don't"],
  ];
  for (let n = 0; n < 3000; n++) {
    let body = "";
    for (let k = 0; k < 12; k++) body += pick(parts);
    if (!body.includes(red)) continue;
    const story = storyText(body, "brand: off");
    if (!drawnStyles(story).length) continue;
    drawn += 1;
    assert.ok(storyValues(story).includes("#f00"), JSON.stringify(body));
  }
  assert.ok(drawn > 300, `${drawn} drawn`);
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
  ["quoted values that never end", filled('color=" '), []],
  ["quoted values in both quotes", filled(`color=" style=' `), []],
  ["formulas and backticks", filled("`:value[a]` "), []],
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

/**
 * The characters that patterns and searches go over while `run` runs: up to each match, the match
 * and what it only looks at (a look ahead is a group here), or the rest of the text without one.
 */
function charactersRead(run) {
  const { exec } = RegExp.prototype,
    { slice, indexOf } = String.prototype;
  let read = 0;
  RegExp.prototype.exec = function (text) {
    const from = this.global || this.sticky ? this.lastIndex : 0,
      match = exec.call(this, text);
    read += 1;
    if (match)
      for (const part of [...match, { length: match.index - from }])
        read += part?.length ?? 0;
    else if (!this.sticky) read += Math.max(0, String(text).length - from);
    return match;
  };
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
  try {
    run();
  } finally {
    RegExp.prototype.exec = exec;
    Object.assign(String.prototype, { slice, indexOf });
  }
  return read;
}

// Counted, not timed: four times the text is about four times the work, never sixteen times.
for (const [name, body] of [
  ['many style="', (n) => 'style="'.repeat(n)],
  ["many style='", (n) => "style='".repeat(n)],
  [
    "many style=\" and one ' never closed",
    (n) => `style='${'style="'.repeat(n)}`,
  ],
  [
    "many style=' and one \" never closed",
    (n) => `style="${"style='".repeat(n)}`,
  ],
  ["both quotes in turn", (n) => `style="style='`.repeat(n)],
  [
    "both quotes, all of one kind first",
    (n) => 'style="'.repeat(n) + "style='".repeat(n),
  ],
  [
    "one closing quote far away",
    (n) => `${'style="'.repeat(n)}${"x ".repeat(4 * n)}"`,
  ],
  [
    "one closing ' far away",
    (n) => `${"style='".repeat(n)}${"x ".repeat(4 * n)}'`,
  ],
])
  for (const [way, read] of [
    [
      "the Public check",
      (text) =>
        assert.equal(
          brandFacts("story", storyText(text, "brand: off")).colourValues
            .length,
          0,
        ),
    ],
    [
      "the save",
      (text) =>
        requireColoursGone(
          "story",
          storyText(text, "brand: off"),
          storyText(text, "brand: on"),
        ),
    ],
  ])
    test(`four times as many styles are about four times the work of ${way}: ${name}`, () => {
      const work = (count) => charactersRead(() => read(body(count)));
      const [small, large] = [work(500), work(2000)];
      assert.ok(small > 500 * 7, `${small} characters: the text was not read`);
      assert.ok(large < small * 6, `${small} then ${large} characters read`);
    });

test("the body starts where the compiler's own reading of the story starts it", () => {
  const nested = `story:\n  scenes:\n    - { id: s-a, title: '<b style="color: #00ff00">n</b>' }\n`,
    body = '<b style="color: #ff0000">first</b>\n\n--- {#s-a}\n# A\n',
    lf = `---\nbrand: off\n${nested}---\n${body}`;
  const crlf = (text) => text.replaceAll("\n", "\r\n");
  // [name, text, whether its front matter can be read; else the whole text counts]
  for (const [name, text, readable] of [
    ["plain", lf, true],
    ["CRLF", crlf(lf), true],
    ["a BOM", `\uFEFF${lf}`, true],
    ["a BOM and CRLF", `\uFEFF${crlf(lf)}`, true],
    [
      "spaces behind the closing line",
      lf.replace(`---\n${body}`, `--- \t\n${body}`),
      true,
    ],
    [
      "--- in a value",
      lf.replace(
        "brand: off\n",
        'brand: off\nnote: |\n  ---\n  more\nother: "a --- b"\n',
      ),
      true,
    ],
    [
      "--- as a line of a quoted value, which ends the front matter",
      `---\nbrand: off\n${nested}note: "a\n---\n${body}`,
      false,
    ],
    ["unclosed", `---\nbrand: off\n${nested}\n${body.split("---")[0]}`, false],
    ["empty", `---\n---\n${body}`, true],
    ["empty, with a BOM and CRLF", `\uFEFF${crlf(`---\n---\n${body}`)}`, true],
    ["none", body, true],
  ]) {
    const { frontMatter, slides } = parsePresentation(text),
      start = frontMatter === null ? 0 : slides[0].firstLineStart,
      hexes = (part) => part.match(/#[0-9a-f]{6}\b/g) ?? [];
    if (frontMatter !== null)
      assert.ok(
        text.startsWith("<b style", start),
        `${name}: starts at ${start}`,
      );
    const expected = hexes(readable ? text.slice(start) : text);
    assert.ok(expected.includes("#ff0000"), name);
    assert.deepEqual(storyValues(text), expected, name);
  }
});

test("markup in a nested title of the front matter draws no colour and is not counted", () => {
  const title = '<b style="color: #ff6600">Plan</b>',
    story = (brand) =>
      storyText(
        "Body",
        [
          `brand: ${brand}`,
          "story:",
          "  scenes:",
          "    - { type: slide, id: s-a }",
          `    - { type: video, id: s-v, title: '${title}', src: "https://example.com/a.mp4", fallback: '${title}' }`,
          "  routes:",
          `    - { id: rt-main, title: '${title}', default: true, stops: [s-a, s-v] }`,
        ].join("\n"),
      );
  const compiled = compilePresentation(story("off"), contract, null);
  assert.deepEqual(compiled.diagnostics, []);
  // The compiler keeps both as written, so the page gets them: as text, outside the slides.
  assert.equal(
    compiled.story.scenes.find(({ id }) => id === "s-v").title,
    title,
  );
  assert.equal(compiled.story.routes[0].title, title);
  const html = compiled.tree.slides
    .map((slide) => renderSlide(slide, manifest))
    .join("");
  assert.match(html, /Body/);
  assert.doesNotMatch(html, /ff6600|Plan/);
  assert.deepEqual(drawnStyles(story("off")), []);
  assert.deepEqual(storyValues(story("off")), []);
  assert.doesNotThrow(() =>
    requireColoursGone("story", story("off"), story("on")),
  );
});

// DG-610 (S4): a word that ends in `style=` or `color=` right before the real attribute.
for (const body of ATTRIBUTE_BEHIND_A_WORD)
  test(`an attribute behind a word that only looks like one is counted, and refuses the way back: ${JSON.stringify(body)}`, () => {
    const off = storyText(body, "brand: off");
    assert.ok(
      compilePresentation(off, contract, null)
        .tree.slides.map((slide) => renderSlide(slide, manifest))
        .join("")
        .includes("color:#1f5f32"),
      `drawn: ${body}`,
    );
    assert.deepEqual(storyValues(off), ["#1f5f32"], body);
    assert.deepEqual(storyValues(waitingStory(body)), ["#1f5f32"], body);
    assert.throws(
      () => requireColoursGone("story", off, storyText(body, "brand: on")),
      (error) =>
        error.rule === "brand-colours-left" &&
        error.brandColours.values.join() === "#1f5f32",
      body,
    );
  });

// DG-610 (S4): `color=` and `background-color=` of a box and of an element, in every quoting.
const ownColour = (attribute) => ({
  box: `:::box{#b-a x=10 y=10 w=40 h=30 ${attribute}}\nWords\n:::`,
  element: `:::callout{${attribute}}\nWords\n:::`,
  "element in a box": `:::box{#b-a x=10 y=10 w=40 h=30}\n:::callout{${attribute}}\nWords\n:::\n:::`,
  "element a box names": `:::box{#b-a x=10 y=10 w=40 h=30 primitive=stat value="42" label="Plants" ${attribute}}\n:::`,
});
for (const key of ["color", "background-color"])
  test(`the ${key} of a box or an element is counted, and refuses the way back on brand`, () => {
    for (const written of [
      `${key}="#1f5f32"`,
      `${key}='#1f5f32'`,
      `${key}=#1f5f32`,
    ])
      for (const [what, body] of Object.entries(ownColour(written))) {
        const off = storyText(body, "brand: off");
        assert.ok(
          compilePresentation(off, contract, null)
            .tree.slides.map((slide) => renderSlide(slide, manifest))
            .join("")
            .includes(`${key}:#1f5f32`),
          `${what}, drawn: ${written}`,
        );
        assert.deepEqual(storyValues(off), ["#1f5f32"], `${what}: ${written}`);
        assert.deepEqual(storyValues(waitingStory(body)), ["#1f5f32"], what);
        assert.throws(
          () => requireColoursGone("story", off, storyText(body, "brand: on")),
          (error) => {
            assert.equal(error.rule, "brand-colours-left");
            assert.deepEqual(
              [...error.brandColours.values],
              ["#1f5f32"],
              `${what}: ${written}`,
            );
            return true;
          },
        );
      }
  });
