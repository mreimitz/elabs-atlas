import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  addPresentationIds,
  parseAttributes,
  parsePresentation,
  walkSlide,
} from "../../server/managed/story-source.mjs";
import { sanitizeHtml } from "../../server/managed/story-html.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { baseThemeDataSource } from "../../server/organization-pack-plugin.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";

// DG-221 steps 2 and 4: the slide grammar, the save-time id pass and the custom-HTML sanitizer.

/** A deterministic `randomId`: base36 of a counter, padded to the asked length. */
function counter() {
  let next = 0;
  return (length) => (next++).toString(36).padStart(length, "0");
}

const FRONT = "---\nkind: customer-pitch\ntemplate: corporate\n---\n";

test("the id pass inserts into each header form and edits nothing else", () => {
  const source = [
    FRONT.trimEnd(),
    "# Before any separator",
    "",
    "---",
    "# Bare separator",
    "### A content heading",
    "",
    "--- {layout=freeform}",
    "# Header without id",
    "::slot{name=canvas}",
    ":::box{x=0 y=0 w=50 h=50}",
    "inside",
    ":::",
    "::diagram{ref=ws/fixture-two-paths}",
    "::image",
    "--- {#s-kept layout=title-content}",
    "# Kept",
    "### Kept heading {#h-kept}",
    '--- {layout=title-content title="open}',
    "# Header that does not parse",
    "",
  ].join("\n");
  const { text, added } = addPresentationIds(source, {
    randomId: counter(),
  });
  assert.deepEqual(
    added.map(({ kind, id }) => [kind, id]),
    [
      ["slide", "s-000"],
      ["slide", "s-001"],
      ["heading", "h-002"],
      ["slide", "s-003"],
      ["box", "b-004"],
      ["embed", "e-005"],
      ["embed", "e-006"],
    ],
  );
  assert.equal(
    text,
    [
      FRONT.trimEnd(),
      "--- {#s-000}",
      "# Before any separator",
      "",
      "--- {#s-001}",
      "# Bare separator",
      "### A content heading {#h-002}",
      "",
      "--- {#s-003 layout=freeform}",
      "# Header without id",
      "::slot{name=canvas}",
      ":::box{#b-004 x=0 y=0 w=50 h=50}",
      "inside",
      ":::",
      "::diagram{#e-005 ref=ws/fixture-two-paths}",
      "::image{#e-006}",
      "--- {#s-kept layout=title-content}",
      "# Kept",
      "### Kept heading {#h-kept}",
      '--- {layout=title-content title="open}',
      "# Header that does not parse",
      "",
    ].join("\n"),
  );
  assert.deepEqual(addPresentationIds(text, { randomId: counter() }).added, []);
});

test("generated ids avoid ids already in the text and reserved ones", () => {
  const source = `${FRONT}--- {#s-000}\n# A\n---\n# B\n`;
  const { added } = addPresentationIds(source, {
    randomId: counter(),
    reserved: ["s-001"],
  });
  assert.deepEqual(added, [{ kind: "slide", id: "s-002", line: 7 }]);
});

test("the id pass refuses a randomId that breaks the id pattern", () => {
  assert.throws(
    () => addPresentationIds(`${FRONT}---\n# A\n`, { randomId: () => "ABC" }),
    TypeError,
  );
});

test("the default id generator gives a prefix and three base36 characters", () => {
  const { added } = addPresentationIds(`${FRONT}---\n# A\n`);
  assert.match(added[0].id, /^s-[0-9a-z]{3}$/);
});

test("slide attributes parse ids, classes, quoted values and problems", () => {
  const parsed = parseAttributes(
    '#s-a .fragment layout=title-content footnote="a = b" hidden=true',
  );
  assert.equal(parsed.id, "s-a");
  assert.deepEqual(parsed.classes, ["fragment"]);
  assert.deepEqual(
    parsed.attributes.map((a) => [a.key, a.value]),
    [
      ["layout", "title-content"],
      ["footnote", "a = b"],
      ["hidden", "true"],
    ],
  );
  assert.deepEqual(parsed.problems, []);
  assert.ok(parseAttributes('title="open').problems.length > 0);
  assert.ok(parseAttributes("hidden hidden").problems.length > 0);
});

test("slots, notes, sibling columns and fences parse into regions", () => {
  const source = [
    FRONT.trimEnd(),
    "--- {#s-a layout=title-2-content}",
    "# Title ==key==",
    "## Sub",
    "::slot{name=left}",
    ":::columns",
    ":::column",
    "one",
    ":::column",
    "two",
    ":::",
    ":::",
    "::slot{name=right}",
    "```",
    ":::not-a-directive",
    "---",
    "```",
    "::notes",
    "Say this [click] then that.",
    "::",
  ].join("\n");
  const { slides } = parsePresentation(source);
  assert.equal(slides.length, 1);
  const [slide] = slides;
  assert.equal(slide.title.text.trim(), "Title ==key==");
  assert.equal(slide.subtitle.text.trim(), "Sub");
  assert.deepEqual(
    slide.regions.map((r) => r.name),
    [null, "left", "right"],
  );
  const columns = slide.regions[1].nodes[0];
  assert.equal(columns.name, "columns");
  assert.deepEqual(
    columns.children.map((n) => n.name),
    ["column", "column"],
  );
  assert.equal(slide.regions[2].nodes[0].fenced, true);
  assert.equal(slide.notes.text.trim(), "Say this [click] then that.");
  assert.deepEqual(slide.unclosed, []);
  assert.deepEqual(slide.strayCloses, []);
});

const vocabulary = {
  pattern: new RegExp(contract.classes.pattern),
  issued: new Set(contract.classes.issued),
};

test("the sanitizer keeps allowlisted tags and issued classes", () => {
  const result = sanitizeHtml(
    '<div class="u-row t-small"><p>Hi <strong>there</strong><br></p><img src="asset:a.png" alt="A"></div>',
    { vocabulary },
  );
  assert.deepEqual(result.problems, []);
  assert.equal(
    result.html,
    '<div class="u-row t-small"><p>Hi <strong>there</strong><br></p><img src="asset:a.png" alt="A"></div>',
  );
  assert.deepEqual(
    result.elements.map((e) => [e.tag, e.parent]),
    [
      ["div", -1],
      ["p", 0],
      ["strong", 1],
      ["br", 1],
      ["img", 0],
    ],
  );
});

test("the sanitizer reports every removal with its rule", () => {
  const cases = [
    ["<script>alert(1)</script>ok", ["L-101"], "ok"],
    ['<p id="x">a</p>', ["L-101"], "<p>a</p>"],
    ['<p onclick="x()">a</p>', ["L-101"], "<p>a</p>"],
    ["<!-- note -->a", ["L-101"], "a"],
    ["<section>a</section>", ["L-101"], "a"],
    ['<p class="my-box">a</p>', ["L-102"], "<p>a</p>"],
    ['<p class="u-unknown">a</p>', ["L-102"], "<p>a</p>"],
    ['<p style="color: var(--pr-accent)">a</p>', ["L-101"], "<p>a</p>"],
    // Any colour value but a role token is a literal; the hex case is fixture L-103 (no colour
    // literal may sit in scripts/, P44).
    ['<p style="color: inherit">a</p>', ["L-101", "L-103"], "<p>a</p>"],
    ['<p style="background: url(x)">a</p>', ["L-101", "L-103"], "<p>a</p>"],
    ['<p bgcolor="x">a</p>', ["L-103"], "<p>a</p>"],
    ['<p style="font-size: 20px">a</p>', ["L-101", "L-104"], "<p>a</p>"],
    ['<font size="5">a</font>', ["L-104"], "a"],
    ["<svg><path/></svg>a", ["L-105"], "a"],
    ['<img src="https://x/y.png">', ["L-105"], ""],
    ['<p class="pr-fixed-logo">a</p>', ["L-110"], "<p>a</p>"],
  ];
  for (const [source, codes, html] of cases) {
    const result = sanitizeHtml(source, { vocabulary });
    assert.deepEqual(
      result.problems.map((p) => p.code),
      codes,
      source,
    );
    assert.equal(result.html, html, source);
  }
});

test("in Markdown the sanitizer keeps code spans and escapes a lone <", () => {
  const result = sanitizeHtml("Use `<div style=x>` and 1 < 2", {
    vocabulary,
    markdown: true,
  });
  assert.deepEqual(result.problems, []);
  assert.equal(result.html, "Use `<div style=x>` and 1 &lt; 2");
});

/** The one module outside server/managed/ the compiler may import. */
const PAIRING = "../../src/spec/story-pairing.mjs";
/** DG-596: the formula language the compiler works document values out with. */
const FORMULAS = "../../src/spec/document-formulas.mjs";
/** DG-475: the figure heroes and styles a story step and a slide embed name. */
const FIGURE_DISPLAY = "../../src/illustration/figure/display.mjs";
/** DG-611: the follow word a story's `template: follow` names. */
const DESIGN_FOLLOW = "../../src/spec/design-follow.mjs";
/** DG-610: the brand line and the strict colour grammar of an off-brand story's styles. */
const BRAND_RULES = "../../src/spec/brand-rules.mjs";
/**
 * The statements of a module's source that load another module, as written: `import … from`, a bare
 * `import "…"` and `export … from`, wherever they stand in a line.
 */
const moduleStatements = (source) => {
  const file = ts.createSourceFile(
    "module.mjs",
    source,
    ts.ScriptTarget.Latest,
  );
  return file.statements
    .filter((statement) => statement.moduleSpecifier)
    .map((statement) => statement.getText(file));
};

test("a module is loaded by three forms of statement, and each one is seen", () => {
  for (const statement of [
    'import { a } from "./x.mjs";',
    'import {\n  a,\n} from "./x.mjs"',
    'import "./x.mjs";',
    'import"./x.mjs"',
    'export * from "./x.mjs";',
    'export { a } from "./x.mjs";',
  ]) {
    assert.deepEqual(moduleStatements(statement), [statement]);
    assert.deepEqual(moduleStatements(`const b = 1; ${statement}`), [
      statement,
    ]);
  }
  for (const other of [
    '// import "./x.mjs";',
    "export const a = 'import \"./x.mjs\"';",
    "export { b }; const b = 1;",
  ])
    assert.deepEqual(moduleStatements(other), []);
});

test("the presentation modules run in a browser bundle: no Node APIs, only yaml and siblings", async () => {
  for (const name of [
    "story-source.mjs",
    "story-html.mjs",
    "story-compile.mjs",
  ]) {
    const source = await readFile(
      fileURLToPath(new URL(`../../server/managed/${name}`, import.meta.url)),
      "utf8",
    );
    const imports = [
      ...source.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm),
    ].map((m) => m[1]);
    for (const specifier of imports)
      assert.ok(
        specifier === "yaml" ||
          /^\.\/story-[a-z]+\.mjs$/.test(specifier) ||
          // DG-366: the one pairing function the compiler (L-010) shares with the player's stage.
          specifier === PAIRING ||
          // DG-441: the YAML write bounds the front matter is held to before it is parsed.
          specifier === "./safe-yaml.mjs" ||
          // DG-596: a document card's :calc[] value is worked out by the shared formula language.
          specifier === FORMULAS ||
          // DG-475: the figure display lists, a module that imports nothing.
          specifier === FIGURE_DISPLAY ||
          // DG-611: the follow word, a module that imports nothing.
          specifier === DESIGN_FOLLOW ||
          // DG-610: the brand rules; their one import is plain data in every build (below).
          specifier === BRAND_RULES,
        `${name} imports ${specifier}`,
      );
    assert.doesNotMatch(
      source,
      /\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b/,
      name,
    );
  }
  // The shared pairing module imports nothing at all, so the bundle stays free of Node APIs.
  const pairing = await readFile(
    fileURLToPath(
      new URL(PAIRING, new URL("../../server/managed/", import.meta.url)),
    ),
    "utf8",
  );
  assert.doesNotMatch(pairing, /^\s*import\s/m, "story-pairing.mjs imports");
  // DG-475: the figure display module imports nothing either and reaches no Node API.
  const display = await readFile(
    fileURLToPath(
      new URL(
        FIGURE_DISPLAY,
        new URL("../../server/managed/", import.meta.url),
      ),
    ),
    "utf8",
  );
  assert.doesNotMatch(display, /^\s*import\s/m, "display.mjs imports");
  assert.doesNotMatch(
    display,
    /\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b/,
    "display.mjs",
  );
  // DG-610: the brand rules reach no Node API. They import one module, the organization pack's
  // data, and every build writes that module as plain data that imports nothing.
  const rules = await readFile(
    fileURLToPath(
      new URL(BRAND_RULES, new URL("../../server/managed/", import.meta.url)),
    ),
    "utf8",
  );
  assert.deepEqual(
    moduleStatements(rules),
    ['import { dialectAliases } from "../themes/base-theme-data.mjs";'],
    "brand-rules.mjs imports",
  );
  const packData = baseThemeDataSource(loadOrganizationPack());
  assert.match(packData, /^export const dialectAliases = /m);
  // Every line is a comment or one exported JSON value, so nothing in it can run or import.
  for (const line of packData.split("\n")) {
    if (line === "" || line.startsWith("//")) continue;
    const value = /^export (?:const \w+ =|default) (.*);$/.exec(line);
    assert.ok(value, `base-theme-data.mjs: ${line.slice(0, 80)}`);
    assert.doesNotThrow(() => JSON.parse(value[1]), line.slice(0, 80));
  }
  assert.doesNotMatch(
    rules,
    /\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b/,
    "brand-rules.mjs",
  );
  assert.doesNotMatch(
    pairing,
    /\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b/,
    "story-pairing.mjs",
  );
  // DG-611: the follow word's module imports nothing and reaches no Node API either.
  const follow = await readFile(
    fileURLToPath(
      new URL(DESIGN_FOLLOW, new URL("../../server/managed/", import.meta.url)),
    ),
    "utf8",
  );
  assert.doesNotMatch(follow, /^\s*import\s/m, "design-follow.mjs imports");
  assert.doesNotMatch(
    follow,
    /\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b/,
    "design-follow.mjs",
  );
  // DG-441: the YAML bounds module imports only yaml and two modules that import nothing, and
  // none of the three reaches a Node API (safe-yaml.mjs counts bytes with TextEncoder).
  const managed = (name) =>
    readFile(
      fileURLToPath(new URL(`../../server/managed/${name}`, import.meta.url)),
      "utf8",
    );
  const importsOf = (source) =>
    [...source.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm)].map(
      (m) => m[1],
    );
  assert.deepEqual(importsOf(await managed("safe-yaml.mjs")).sort(), [
    "./asset-kinds.mjs",
    "./store-errors.mjs",
    "yaml",
  ]);
  for (const name of ["safe-yaml.mjs", "asset-kinds.mjs", "store-errors.mjs"]) {
    const source = await managed(name);
    if (name !== "safe-yaml.mjs")
      assert.deepEqual(importsOf(source), [], `${name} imports`);
    // Comments may name Node APIs (safe-yaml.mjs explains why it does not use Buffer); the code
    // may not.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(
      code,
      /\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b/,
      name,
    );
  }
});

test("DG-596: the formula language the story compiler imports stays browser-safe", async () => {
  // Walk every module document-formulas.mjs reaches: each is a relative sibling under src/spec/
  // or the formula library, and no code (comments aside) reaches a Node API.
  const seen = new Set();
  const queue = [
    new URL(FORMULAS, new URL("../../server/managed/", import.meta.url)),
  ];
  const external = new Set();
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const source = await readFile(fileURLToPath(url), "utf8");
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(
      code,
      /\bimport\(|\brequire\(|\bprocess\.|\bBuffer\b|"node:/,
      url.pathname,
    );
    for (const m of code.matchAll(
      /^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"/gm,
    )) {
      if (m[1].startsWith(".")) queue.push(new URL(m[1], url));
      else external.add(m[1]);
    }
  }
  assert.deepEqual([...external].sort(), ["@formulajs/formulajs"]);
  assert.ok(seen.size > 3, `walked ${seen.size} modules`);
  for (const href of seen) assert.match(href, /\/src\/spec\//, href);
});

test("a slide's directives and headings are walked depth first, however deep they stand", () => {
  const heading = (text) => ({ type: "heading", text });
  const box = (text, children) => ({ type: "directive", text, children });
  const names = (slide) => [...walkSlide(slide)].map(({ text }) => text);
  assert.deepEqual(
    names({
      regions: [
        {
          nodes: [
            heading("1"),
            box("2", [box("3", [heading("4")]), box("5", []), heading("6")]),
            heading("7"),
          ],
        },
        { nodes: [] },
        { nodes: [box("8", [heading("9")])] },
      ],
    }),
    ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
  );
  let nodes = [heading("last")];
  for (let level = 0; level < 50000; level++) nodes = [box("box", nodes)];
  const walked = names({ regions: [{ nodes }] });
  assert.equal(walked.length, 50001);
  assert.equal(walked.at(-1), "last");
});
