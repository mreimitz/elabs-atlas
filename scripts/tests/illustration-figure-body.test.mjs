/**
 * DG-472 milestone 5: the illustration file body `figure` (docs/dialect-v2.md §16). The six
 * round-trip models (src/illustration/figure/models/) check clean, compile twice to the same
 * figure node, and draw a derived still whose parts are the model's parts. A figure is the only
 * body: elements, arrows, a scene or svg beside it is refused at that key. The model's and its
 * still's findings (a mounting cycle, an unknown field, a value out of bounds, a state that
 * pushes a part into its parent) are `bad-figure` issues on the field they name; nothing throws.
 * A part id is a story target, a note's and a callout's `at`, and the root `parts` key. The still
 * is never in the normalized document or the source. The v2 schema and the editor's completions
 * take exactly the model's field lists.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { runnerImport } from "vite";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const M = await load("scripts/tests/helpers/illustration-kind-entry.ts");
const { schemasAt } = await load("src/editor/yaml-schema.ts");
const { sanitizePublishedText } = await load("src/viewer/manifest.ts");

const MODELS = `${root}src/illustration/figure/models/`;
const NAMES = readdirSync(MODELS)
  .filter((f) => f.endsWith(".figure.yaml"))
  .sort();
const model = (name) => readFileSync(`${MODELS}${name}`, "utf8");
const CRATE = model("line-crate.figure.yaml");

const check = (text) => M.checkText(text, M.ICON_NAMES);
const errors = (result) => result.issues.filter((i) => i.severity === "error");
const at = (result, code, path) =>
  result.issues.some((i) => i.code === code && i.path === path);

test("the six models parse, normalize, validate and compile with no issue, twice the same", () => {
  assert.equal(NAMES.length, 6);
  for (const name of NAMES) {
    const text = model(name);
    const first = check(text);
    assert.deepEqual(first.issues, [], name);
    assert.equal(first.ok, true, name);
    assert.deepEqual(check(text), first, `${name}: deterministic`);
    const ids = parse(text).figure.parts.map((p) => p.id);
    assert.deepEqual([...first.ast.illustration.figure.partIds], ids, name);
    assert.equal(first.spec.nodes.length, 1, name);
    const data = first.spec.nodes[0].data;
    assert.equal(first.spec.nodes[0].type, M.ILLUSTRATION_FIGURE_TYPE, name);
    assert.ok(data.svg.startsWith("<svg"), name);
    assert.ok(data.width > 0 && data.height > 0, name);
    assert.equal(data.partCount, ids.length, name);
    // Each model part is one named part of the still.
    const drawn = [...data.svg.matchAll(/data-part="([^"]+)"/g)].map(
      (m) => m[1],
    );
    assert.deepEqual([...new Set(drawn)].sort(), [...ids].sort(), name);
    // The root parts documents the model's parts.
    for (const [id, doc] of Object.entries(parse(text).parts ?? {}))
      assert.equal(data.parts[id].title, doc.title, `${name}: ${id}`);
    const again = M.compileIllustration(first.ast);
    assert.equal(again.spec.nodes[0].data.svg, data.svg, name);
  }
});

/** A figure with body `key` (`value`, its YAML line) beside it is refused at `key`. */
function beside(key, value) {
  const result = check(`${CRATE}${value}\n`);
  assert.equal(result.ok, false);
  const refusal = result.issues.find(
    (i) => i.code === "bad-figure" && i.path === key,
  );
  assert.ok(refusal, JSON.stringify(result.issues));
  assert.equal(refusal.severity, "error");
  assert.match(refusal.message, new RegExp(`remove ${key}, or remove figure`));
}

test("a figure with elements beside it is refused at elements", () =>
  beside("elements", "elements: [{ id: box, type: tile, at: [0, 0] }]"));

test("a figure with arrows beside it is refused at arrows", () =>
  beside("arrows", "arrows: [{ from: a, to: b }]"));

test("a figure with scene beside it is refused at scene", () =>
  beside("scene", "scene: { grid: true }"));

test("a figure with svg beside it is refused at svg", () =>
  beside("svg", "svg: '<svg xmlns=\"http://www.w3.org/2000/svg\"/>'"));

test("a mounting cycle is an issue on the mounts that close it", () => {
  const result = check(
    CRATE.replace(
      "    - id: feet\n",
      "    - id: feet\n      mounts: { on: lid, from: up }\n",
    ),
  );
  assert.equal(result.ok, false);
  assert.ok(at(result, "bad-figure", "figure.parts[1].mounts.on"));
  assert.ok(at(result, "bad-figure", "figure.parts[4].mounts.on"));
  assert.match(
    result.issues.find((i) => i.path === "figure.parts[4].mounts.on").message,
    /mounting cycle/,
  );
});

test("an unknown field is an issue on that field", () => {
  const result = check(
    CRATE.replace(
      "      clock: tween\n",
      "      clock: tween\n      colour: red\n",
    ),
  );
  assert.deepEqual(
    errors(result).map((i) => [i.code, i.path]),
    [["bad-figure", "figure.parts[4].colour"]],
  );
  assert.match(errors(result)[0].message, /unknown field "colour"/);
});

test("a value out of bounds is an issue on that value", () => {
  const result = check(
    CRATE.replace("count: 2, step: [100", "count: 99, step: [100"),
  );
  assert.ok(
    at(result, "bad-figure", "figure.parts[0].solids[0].repeat.count"),
    JSON.stringify(result.issues),
  );
  assert.match(
    result.issues.find(
      (i) => i.path === "figure.parts[0].solids[0].repeat.count",
    ).message,
    /out of bounds: 2 to 24/,
  );
});

test("a state that pushes a part into the part it mounts on is an issue on the state", () => {
  const result = check(
    CRATE.replace("off: { move: [0, 0, 16] }", "off: { move: [0, 0, -30] }"),
  );
  assert.deepEqual(
    errors(result).map((i) => [i.code, i.path]),
    [["bad-figure", "figure.parts[4].states.off"]],
  );
  // A refused model is not derived: no still is handed on.
  assert.equal(result.spec.nodes[0].data.svg, "");
});

test("the root parts names model parts only", () => {
  const result = check(
    CRATE.replace(
      "  grip: { title: Grip }",
      "  grip: { title: Grip }\n  gripp: { title: Grip 2 }",
    ),
  );
  assert.deepEqual(
    errors(result).map((i) => [i.code, i.path, i.suggestion]),
    [["unknown-part", "parts.gripp", "grip"]],
  );
});

test("junk under figure is reported, never thrown", () => {
  const head = 'diagram: "2"\nkind: illustration\n';
  for (const body of [
    "figure: 3",
    "figure: []",
    "figure: { parts: [null, 3, { id: 4 }] }",
    "figure: { model: atlas-figure/1, intro: none, hero: a, parts: [{ id: a, solids: [{ circle: 1e400, at: [0, 0], span: [0, 1] }] }] }",
    "figure: { model: atlas-figure/2, intro: fly, hero: [], parts: {} }",
  ]) {
    const result = check(`${head}${body}\n`);
    assert.equal(result.ok, false, body);
    assert.ok(errors(result).length > 0, body);
    for (const i of errors(result))
      assert.ok(i.path === "figure" || i.path.startsWith("figure."), body);
  }
});

test("a part id is a story target, a note's and a callout's at", () => {
  const text = `${CRATE}notes:
  - { at: lid, text: Lifts off. }
story:
  steps:
    - title: The lid
      targets: [lid, body]
      callouts: [{ at: latches, text: Two latches. }]
`;
  const result = check(text);
  assert.deepEqual(result.issues, []);
  const story = M.resolveIllustrationStory(result.ast, result.spec);
  const figure = result.spec.nodes[0].id;
  assert.deepEqual(story.steps[0].nodeIds, [figure]);
  assert.deepEqual(story.steps[0].parts, {
    [figure]: ["lid", "body", "latches"],
  });

  const wrong = check(
    text.replace("targets: [lid, body]", "targets: [lidd, body]"),
  );
  const miss = wrong.issues.find((i) => i.path === "story.steps[0].targets[0]");
  assert.equal(miss.code, "unknown-story-target");
  assert.equal(miss.suggestion, "lid");
});

test("the still is derived, never in the normalized document or the source", () => {
  for (const name of NAMES) {
    const result = check(model(name));
    const illustration = result.ast.illustration;
    assert.equal(illustration.drawing, undefined, name);
    // DG-476: the display (style and hero drawing) sits beside the model, never a still.
    assert.deepEqual(Object.keys(illustration.figure).sort(), [
      "display",
      "model",
      "ok",
      "partIds",
      "parts",
    ]);
    assert.equal(JSON.stringify(illustration).includes("<svg"), false, name);
    assert.equal(model(name).includes("<svg"), false, name);
    assert.deepEqual(illustration.figure.model, parse(model(name)).figure);
  }
});

test("the published text keeps the figure body", () => {
  const out = parse(sanitizePublishedText(CRATE));
  assert.deepEqual(out.figure, parse(CRATE).figure);
  assert.deepEqual(out.parts, parse(CRATE).parts);
});

test("the v2 schema accepts the six models and rejects a figure the model refuses", () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  ajv.addSchema(
    JSON.parse(
      readFileSync(`${root}schema/arch-diagram.v1.schema.json`, "utf8"),
    ),
  );
  const v2 = ajv.compile(
    JSON.parse(
      readFileSync(`${root}schema/arch-diagram.v2.schema.json`, "utf8"),
    ),
  );
  for (const name of NAMES)
    assert.equal(
      v2(parse(model(name))),
      true,
      `${name}: ${ajv.errorsText(v2.errors)}`,
    );
  const crate = parse(CRATE);
  const refused = [
    (f) => (f.parts[4].colour = "red"),
    (f) => (f.colour = "red"),
    (f) => (f.parts[1].solids[0].glow = 1),
    (f) => (f.parts[1].solids[0].marks[0].text = "Label"),
    (f) => (f.parts[0].solids[0].repeat.count = 99),
    (f) => (f.parts[4].states.rest = { move: [0, 0, 1] }),
    (f) => (f.parts[4].on.click.hold = 9000),
    (f) => (f.intro = "fly"),
    (f) => (f.model = "atlas-figure/2"),
  ];
  for (const change of refused) {
    const doc = structuredClone(crate);
    change(doc.figure);
    assert.equal(v2(doc), false, String(change));
  }
});

/** A `const NAME = [ … ];` field list of the model, read from its source. */
const MODEL_SOURCE = readFileSync(
  `${root}src/illustration/figure/model.mjs`,
  "utf8",
);
function modelList(name) {
  const found = MODEL_SOURCE.match(
    new RegExp(`const ${name} = \\[([^\\]]*)\\];`),
  );
  assert.ok(found, name);
  return [...found[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

test("the schema and the editor's completions take exactly the model's field lists", () => {
  const text = `${CRATE}`;
  const keys = (path) =>
    [
      ...new Set(
        schemasAt(path, text).flatMap((s) => Object.keys(s.properties ?? {})),
      ),
    ].sort();
  const expect = (name) => [...modelList(name)].sort();
  assert.deepEqual(keys(["figure"]), expect("BODY_FIELDS"));
  assert.deepEqual(keys(["figure", "parts", 0]), expect("PART_FIELDS"));
  assert.deepEqual(
    keys(["figure", "parts", 1, "mounts"]),
    expect("MOUNT_FIELDS"),
  );
  assert.deepEqual(
    keys(["figure", "parts", 0, "solids", 0]),
    expect("SOLID_FIELDS"),
  );
  assert.deepEqual(
    keys(["figure", "parts", 1, "solids", 0, "marks", 0]),
    expect("MARK_FIELDS"),
  );
  assert.deepEqual(
    keys(["figure", "parts", 0, "solids", 0, "repeat"]),
    expect("REPEAT_FIELDS"),
  );
  assert.deepEqual(
    keys(["figure", "parts", 4, "states", "lift"]),
    expect("STATE_FIELDS"),
  );
  assert.deepEqual(
    keys(["figure", "parts", 4, "states", "lift", "turn"]),
    expect("TURN_FIELDS"),
  );
  assert.deepEqual(
    keys(["figure", "parts", 4, "on", "click"]),
    expect("CLICK_FIELDS"),
  );
  // The root of an illustration file offers figure.
  assert.ok(
    schemasAt([], text).some((s) =>
      Object.hasOwn(s.properties ?? {}, "figure"),
    ),
  );
});

test("a title with brackets, a colon or a scheme draws, and the figure keeps it whole", () => {
  // The still's root label is an attribute value: the figure contract reads a bracket as a
  // function call and a colon after a letter as a scheme. The still's name leaves those out;
  // the figure's title is the title as written.
  for (const [title, name] of [
    ["Pump (v2)", "Pump [v2]"],
    ["alert(1)", "alert[1]"],
    ["see javascript: here", "see javascript here"],
    ["url(x)", "url[x]"],
    ["Note: A 10:30", "Note A 10 30"],
    ["a\\b /* c */", "a b / * c */"],
    ["tab\tand\u200bjoin\u0007bell", "tab andjoin bell"],
    ["( : )", "[ ]"],
    [":", "Illustration"],
    [
      `A </title><script>x</script> & "q" ]]>`,
      `A </title><script>x</script> & "q" ]]>`,
    ],
  ]) {
    const result = check(
      CRATE.replace(/^title: .*$/m, `title: ${JSON.stringify(title)}`),
    );
    assert.deepEqual(result.issues, [], title);
    const data = result.spec.nodes[0].data;
    assert.equal(data.title, title, title);
    assert.ok(data.svg.startsWith("<svg"), title);
    const label = /^<svg[^>]* aria-label="([^"]*)"/.exec(data.svg)?.[1];
    const escape = (t) =>
      t
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    assert.equal(label, escape(name), title);
  }
});

test("a title with a character XML does not allow, or a very long title, draws", () => {
  // The still's name leaves out what XML 1.0 does not allow (U+FFFE, U+FFFF, a lone surrogate)
  // and keeps at most 160 characters, never half a pair; the figure keeps the title as written.
  const long = `${"Pump ".repeat(400)}end`;
  const cut = Array.from("\u{1F680}".repeat(200)).slice(0, 160).join("");
  for (const [yaml, title, name] of [
    ['"x\\uFFFEy"', "x\uFFFEy", "xy"],
    ['"x\\uFFFFy"', "x\uFFFFy", "xy"],
    ['"x\\uD800y"', "x\uD800y", "xy"],
    ['"\\uFFFE"', "\uFFFE", "Illustration"],
    [JSON.stringify(long), long, "Pump ".repeat(32).trim()],
    [JSON.stringify("\u{1F680}".repeat(200)), "\u{1F680}".repeat(200), cut],
  ]) {
    const result = check(CRATE.replace(/^title: .*$/m, `title: ${yaml}`));
    assert.deepEqual(result.issues, [], JSON.stringify(title));
    const data = result.spec.nodes[0].data;
    assert.equal(data.title, title, JSON.stringify(title));
    assert.ok(data.svg.startsWith("<svg"), JSON.stringify(title));
    const label = /^<svg[^>]* aria-label="([^"]*)"/.exec(data.svg)?.[1];
    assert.equal(label, name, JSON.stringify(title));
    assert.ok(Array.from(label).length <= 160);
  }
});

/**
 * compile-illustration's exports with the kit's `deriveStill` wrapped by `body` (the runner's
 * transform hook; `still` is the kit's result).
 */
async function compileWithDerive(body) {
  const { module } = await runnerImport(
    `${root}src/spec/compile/compile-illustration.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [
        {
          name: "figure-still-stub",
          transform(code, id) {
            if (!id.endsWith("/src/illustration/figure/derive.mjs")) return;
            assert.ok(code.includes("export function deriveStill("));
            return `${code.replace("export function deriveStill(", "function deriveStillKit(")}
export function deriveStill(figure, options) {
  const still = deriveStillKit(figure, options);
  ${body}
}`;
          },
        },
      ],
    },
  );
  return module;
}

test("a still the figure contract refuses, or that has no size, is an issue and an empty still", async () => {
  const ast = check(CRATE).ast;
  for (const [svg, why] of [
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>x()</script></svg>',
      /^figure: the still could not be drawn: The SVG image /,
    ],
    [
      '<svg xmlns="http://www.w3.org/2000/svg"><g data-part="lid"/></svg>',
      /^figure: the still could not be drawn: it has no size$/,
    ],
  ]) {
    const { compileIllustration } = await compileWithDerive(
      `return { ...still, svg: ${JSON.stringify(svg)} };`,
    );
    const compiled = compileIllustration(ast);
    assert.equal(compiled.spec.nodes[0].data.svg, "", svg);
    assert.deepEqual(
      compiled.issues.map((i) => [i.code, i.path]),
      [["bad-figure", "figure"]],
      svg,
    );
    assert.match(compiled.issues[0].message, why, svg);
  }
});

test("a model the kit refuses at compile gives an empty still and an issue", async () => {
  const accepted = check(CRATE);
  assert.deepEqual(accepted.issues, []);
  const figure = accepted.ast.illustration.figure;

  // A model changed after the dialect accepted it: the kit's own findings are the issues.
  const changed = structuredClone(figure.model);
  changed.parts[4].mounts.on = "nowhere";
  const ast = {
    ...accepted.ast,
    illustration: {
      ...accepted.ast.illustration,
      figure: { ...figure, model: changed },
    },
  };
  const compiled = M.compileIllustration(ast);
  assert.equal(compiled.spec.nodes[0].data.svg, "");
  assert.deepEqual(
    compiled.issues.map((i) => [i.code, i.path]),
    [["bad-figure", "figure.parts[4].mounts.on"]],
  );

  // A still the kit cannot derive at all (it throws) is one issue on figure.
  const { figureStill } = await compileWithDerive(
    'throw new Error("no still");',
  );
  const thrown = figureStill("A crate", figure);
  assert.equal(thrown.drawing.svg, "");
  assert.equal(thrown.drawing.ok, false);
  assert.deepEqual(
    thrown.issues.map((i) => [i.code, i.path, i.message]),
    [["bad-figure", "figure", "figure: the still cannot be derived: no still"]],
  );
});
