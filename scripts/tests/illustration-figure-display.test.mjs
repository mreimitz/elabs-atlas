/**
 * DG-476 M1: a figure model's root `display` (docs/dialect-v2.md §16.6), how the figure is shown
 * beside the model and never inside it. Without it the figure is the line style with the
 * accent-line hero and the still is the one it always was. `accent` draws the still with the
 * solid-accent hero, `hero: dark-line` with the dark line; the shader styles' still is the line
 * still (their fallback). A wrong key or word is `bad-figure` at that key, a hero beside another
 * style is a warning, and display without a figure is refused. The v2 schema and the editor's
 * completions take exactly style and hero.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const { deriveStill } = await import(
  `${root}src/illustration/figure/derive.mjs`
);
const { figureStillName } = await import(
  `${root}src/illustration/figure/still-name.mjs`
);
const D = await import(`${root}src/illustration/figure/display.mjs`);

const CRATE = readFileSync(
  `${root}src/illustration/figure/models/line-crate.figure.yaml`,
  "utf8",
);
const check = (text) => M.checkText(text, M.ICON_NAMES);
const withDisplay = (yaml) => `${CRATE}display: ${yaml}\n`;
const svgOf = (result) => result.spec.nodes[0].data.svg;
const kitStill = (hero) =>
  deriveStill(parse(CRATE).figure, {
    title: figureStillName(parse(CRATE).title),
    ...(hero ? { hero } : {}),
  }).svg;
const issueAt = (result, path) =>
  result.issues.find((i) => i.code === "bad-figure" && i.path === path);

test("without display the figure is line with the accent-line hero, and its still is the kit's default still", () => {
  const result = check(CRATE);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.ast.illustration.figure.display, {
    style: "line",
    hero: "accent-line",
  });
  assert.equal(svgOf(result), kitStill());
});

test("style accent draws the still with the solid-accent hero; hero dark-line with the dark line", () => {
  const accent = check(withDisplay("{ style: accent }"));
  assert.deepEqual(accent.issues, []);
  assert.equal(svgOf(accent), kitStill("solid-accent"));
  assert.notEqual(svgOf(accent), kitStill());
  const dark = check(withDisplay("{ hero: dark-line }"));
  assert.deepEqual(dark.issues, []);
  assert.deepEqual(dark.ast.illustration.figure.display, {
    style: "line",
    hero: "dark-line",
  });
  assert.equal(svgOf(dark), kitStill("dark-line"));
  assert.notEqual(svgOf(dark), kitStill());
});

test("a shader style's still is the line still, its fallback", () => {
  for (const style of D.SHADER_STYLES) {
    const result = check(withDisplay(`{ style: ${style} }`));
    assert.deepEqual(result.issues, [], style);
    assert.equal(result.ast.illustration.figure.display.style, style);
    assert.equal(svgOf(result), kitStill(), style);
  }
});

test("display stays beside the model: the model and its source are unchanged", () => {
  const result = check(withDisplay("{ style: pencil }"));
  assert.deepEqual(result.ast.illustration.figure.model, parse(CRATE).figure);
  assert.equal(
    Object.hasOwn(result.ast.illustration.figure.model, "display"),
    false,
  );
});

test("an unknown style, hero or key is an error at that key and is not read", () => {
  const style = check(withDisplay("{ style: neon }"));
  assert.equal(issueAt(style, "display.style")?.severity, "error");
  assert.match(
    issueAt(style, "display.style").message,
    /line, accent, dots, pencil or walls/,
  );
  assert.equal(style.ast.illustration.figure.display.style, "line");
  const hero = check(withDisplay("{ hero: solid-accent }"));
  assert.equal(issueAt(hero, "display.hero")?.severity, "error");
  assert.match(issueAt(hero, "display.hero").message, /style: accent/);
  const key = check(withDisplay("{ styel: dots }"));
  assert.equal(issueAt(key, "display.styel")?.severity, "error");
  assert.match(issueAt(key, "display.styel").message, /did you mean "style"/);
  const shape = check(withDisplay("dots"));
  assert.equal(issueAt(shape, "display")?.severity, "error");
});

test("a hero beside a style other than line is a warning", () => {
  const result = check(withDisplay("{ style: dots, hero: dark-line }"));
  const warning = issueAt(result, "display.hero");
  assert.equal(warning?.severity, "warning");
  assert.equal(result.ok, true);
  assert.equal(svgOf(result), kitStill());
});

test("display without a figure is refused at display", () => {
  const result = check(
    `diagram: "2"\nkind: illustration\ntitle: T\ndisplay: { style: dots }\nelements: [{ id: box, type: tile, at: [0, 0] }]\n`,
  );
  assert.equal(issueAt(result, "display")?.severity, "error");
  assert.match(
    issueAt(result, "display").message,
    /write a figure, or remove display/,
  );
});

test("the v2 schema takes display with style and hero only, and the editor offers exactly those", () => {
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
  for (const style of D.FIGURE_STYLES)
    assert.equal(v2(parse(withDisplay(`{ style: ${style} }`))), true, style);
  assert.equal(v2(parse(withDisplay("{ hero: dark-line }"))), true);
  assert.equal(v2(parse(withDisplay("{ style: neon }"))), false);
  assert.equal(v2(parse(withDisplay("{ hero: solid-accent }"))), false);
  assert.equal(v2(parse(withDisplay("{ glow: true }"))), false);
  const keys = Object.keys(
    Object.assign(
      {},
      ...schemasAt(["display"], withDisplay("{}")).map(
        (s) => s.properties ?? {},
      ),
    ),
  ).sort();
  assert.deepEqual(keys, ["hero", "style"]);
});

test("resolveDisplay lays a host override over the file's display, key by key", () => {
  assert.deepEqual(D.resolveDisplay(undefined, undefined), D.DEFAULT_DISPLAY);
  assert.deepEqual(
    D.resolveDisplay(
      { style: "accent", hero: "dark-line" },
      { style: "walls" },
    ),
    { style: "walls", hero: "dark-line" },
  );
  assert.deepEqual(D.resolveDisplay({ style: "dots" }, { style: "neon" }), {
    style: "dots",
    hero: "accent-line",
  });
  assert.equal(D.stillHero({ style: "accent" }), "solid-accent");
  assert.equal(D.stillHero({ style: "line", hero: "dark-line" }), "dark-line");
  assert.equal(D.stillHero({ style: "pencil", hero: "dark-line" }), undefined);
  assert.equal(D.stillHero({}), undefined);
});
