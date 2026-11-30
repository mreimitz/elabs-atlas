/**
 * DG-471 (milestone 1, owner decision 2026-11-29): the three line tones of a line figure,
 * `ink-edge` (the silhouette), `ink-mid` (an inner line) and `ink-mark` (a flat mark, a background
 * part or a dashed guide), are tokens in every closed token list at once, with theme roles that
 * default to `--muted-foreground`, `--border-strong` and `--rule-strong`. A drawing or a palette
 * that names only the seven old tokens is what it always was.
 *
 * Every module is read through its namespace, so a tree without a new export fails the tests
 * that use it and not the whole file's load.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import YAML from "yaml";
import { installEditorDom } from "./helpers/editor-dom.mjs";

const win = installEditorDom();
after(() => win.close());

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, "utf8");
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const LINE = ["ink-edge", "ink-mid", "ink-mark"];
const SOURCE = {
  "ink-edge": "--muted-foreground",
  "ink-mid": "--border-strong",
  "ink-mark": "--rule-strong",
};
const SEVEN = [
  "ink",
  "ink-faint",
  "paper",
  "wash",
  "shade",
  "accent",
  "accent-2",
];

const contract = await import("../../server/managed/svg-contract.mjs");
const authoringContract =
  await import("../../src/illustration/authoring/svg-contract-v1.mjs");
const kit = await import("../../src/illustration/kit/tokens.mjs");
const filePalette = await import("../../src/illustration/kit/file-palette.mjs");
const profiles =
  await import("../../src/illustration/authoring/profiles-v1.mjs");
const drawing = await import("../../src/themes/drawing-palette.mjs");
const content = await import("../../src/themes/content-root.mjs");
const { SHIPPED_BASE } = await import("../../src/spec/theme-resolution.mjs");
const { CORPORATE_THEME } =
  await import("../../src/themes/corporate/corporate-theme.mjs");

const EVENT = YAML.parse(read("tests/fixtures/design/event.theme.yaml"));
const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const palette = (extra = {}) => ({ ...filePalette.THEMES.light, ...extra });

test("every closed token list names the three line tones", async () => {
  for (const list of [
    contract.ILLUSTRATION_TOKENS,
    authoringContract.ILLUSTRATION_TOKENS,
    kit.TOKENS,
  ])
    for (const token of [...SEVEN, ...LINE, "accent-side"])
      assert.ok(list.includes(token), token);
  const { ILLUSTRATION_TOKEN_NAMES } = await load(
    "src/illustration/inline/sanitise.ts",
  );
  // DG-471 milestone 4b: and the solid accent hero's side tone, computed, not a theme role.
  assert.deepEqual(
    [...ILLUSTRATION_TOKEN_NAMES].sort(),
    [...SEVEN, ...LINE, "accent-side"].sort(),
  );
  const defaults = JSON.parse(
    read("pack/neutral/theme/extension-defaults.json"),
  );
  for (const role of LINE)
    assert.equal(defaults.roles.illustration[role], SOURCE[role], role);
  const schema = JSON.parse(read("schema/theme.v1.json"));
  for (const role of LINE)
    assert.ok(
      schema.properties.illustration.properties[role],
      `schema ${role}`,
    );
  const css = read("pack/neutral/theme/themes.css");
  for (const role of LINE)
    assert.match(css, new RegExp(`--atlas-brand-illustration-${role}:`), role);
  const { printTokens } = await load("src/illustration/inline/print-tokens.ts");
  for (const design of ["plain", "whitepaper"])
    for (const role of LINE)
      assert.match(printTokens(design)[role], /^var\(--/, `${design} ${role}`);
  assert.deepEqual(filePalette.LINE_ROLES, LINE);
  assert.deepEqual(
    filePalette.PALETTE_ROLES,
    SEVEN,
    "the seven stay the seven",
  );
});

test("a part drawn on a solid fill turns every ink paper, the line tones and the hero's side tone included", async () => {
  const { repaint } = await import("../../src/illustration/kit/primitives.mjs");
  const inks = [
    "ink",
    "ink-faint",
    "accent",
    "accent-2",
    ...LINE,
    "accent-side",
  ];
  const node = {
    name: "g",
    attrs: {},
    children: inks.map((t) => ({
      name: "path",
      attrs: { fill: kit.paint(t), stroke: kit.paint(t) },
      children: [],
    })),
  };
  const out = repaint(node, "paper");
  for (const [i, t] of inks.entries())
    for (const key of ["fill", "stroke"])
      assert.equal(
        out.children[i].attrs[key],
        kit.paint("paper"),
        `${key} ${t}`,
      );
});

test("a figure may paint with a line tone; a token outside the list is still refused", async () => {
  for (const role of LINE) {
    const text = svg(
      `<path d="M10 10 H90" stroke="var(--${role})" fill="none"/>`,
    );
    assert.equal(contract.checkSvgText(text, { figure: true }).ok, true, role);
    assert.equal(
      authoringContract.checkSvgText(text, { figure: true }).ok,
      true,
      `authoring ${role}`,
    );
  }
  const unknown = svg(
    `<path d="M10 10 H90" stroke="var(--ink-dark)" fill="none"/>`,
  );
  assert.equal(contract.checkSvgText(unknown, { figure: true }).ok, false);
  const { sanitiseIllustration } = await load(
    "src/illustration/inline/sanitise.ts",
  );
  // The inline reader keeps a token it knows and drops the drawing for one it does not.
  const drawn = (role) =>
    svg(
      `<g data-part="body"><rect x="10" y="10" width="80" height="60" fill="var(--paper)" stroke="var(--${role})"/></g>`,
    );
  for (const role of LINE)
    assert.notEqual(sanitiseIllustration(drawn(role)), null, role);
  assert.notEqual(sanitiseIllustration(drawn("ink")), null);
});

test("the kit paints a line tone with its file default and writes it in every theme", () => {
  assert.equal(kit.paint("ink-edge"), "var(--ink-edge, #5F646A)");
  assert.equal(kit.paint("ink-mid"), "var(--ink-mid, #8C8F94)");
  assert.equal(kit.paint("ink-mark"), "var(--ink-mark, #A8ABAF)");
  assert.equal(
    kit.paint("ink"),
    "var(--ink, #414853)",
    "an old token is unchanged",
  );
  assert.match(kit.themeCss("dark"), /--ink-mark: #51565C;/);
  assert.match(kit.themeCss("print"), /--ink-edge: #5F646A;/);
  assert.throws(() => kit.paint("ink-dark"), /unknown colour token/);
});

test("the line tones' file defaults are the neutral default theme's screen tokens", () => {
  for (const scheme of ["light", "dark"])
    for (const role of LINE)
      assert.equal(
        filePalette.LINE_THEMES[scheme][role],
        drawing.hexColour(SHIPPED_BASE.tokens[scheme][SOURCE[role]]),
        `${scheme} ${role}`,
      );
  assert.deepEqual(
    filePalette.LINE_THEMES.print,
    filePalette.LINE_THEMES.light,
  );
});

test("a file palette is the seven roles, or the seven and all three line tones", () => {
  assert.deepEqual(Object.keys(filePalette.readFilePalette(palette())), SEVEN);
  const ten = palette(filePalette.LINE_THEMES.light);
  assert.deepEqual(Object.keys(filePalette.readFilePalette(ten)), [
    ...SEVEN,
    ...LINE,
  ]);
  assert.throws(
    () => filePalette.readFilePalette(palette({ "ink-edge": "#5F646A" })),
    /exactly/,
  );
  assert.throws(
    () => filePalette.readFilePalette({ ...ten, extra: "#000000" }),
    /exactly/,
  );
  assert.throws(
    () => filePalette.readFilePalette({ ...ten, "ink-mid": "#8c8f94" }),
    /not #RRGGBB/,
  );
});

test("a drawing of the seven tokens keeps its bytes; a line tone is repainted only by a palette that carries it", () => {
  const seven = svg(
    `<rect width="10" height="10" fill="var(--paper, #FFFFFF)" stroke="var(--ink, #414853)"/>`,
  );
  const ten = palette(filePalette.LINE_THEMES.light);
  assert.equal(profiles.applyFilePalette(seven, palette()), seven);
  assert.equal(profiles.applyFilePalette(seven, ten), seven);
  assert.equal(drawing.repaintDrawingFallbacks(seven, palette()), seven);
  assert.equal(drawing.repaintDrawingFallbacks(seven, ten), seven);
  const line = svg(
    `<path d="M0 0 H9" stroke="var(--ink-edge, #5F646A)"/><path d="M0 4 H9" stroke="var(--ink, #414853)"/>`,
  );
  const dark = { ...filePalette.THEMES.dark, ...filePalette.LINE_THEMES.dark };
  // The seven-role palette repaints the seven and leaves the line tone's backup as built.
  assert.equal(
    profiles.applyFilePalette(line, filePalette.THEMES.dark),
    line.replace("#414853", "#EDEFF1"),
  );
  assert.equal(
    drawing.repaintDrawingFallbacks(line, filePalette.THEMES.dark),
    line.replace("#414853", "#EDEFF1"),
  );
  const repainted = line
    .replace("#414853", "#EDEFF1")
    .replace("#5F646A", "#A1A5AB");
  assert.equal(profiles.applyFilePalette(line, dark), repainted);
  assert.equal(drawing.repaintDrawingFallbacks(line, dark), repainted);
});

test("the theme's line roles follow --muted-foreground, --border-strong and --rule-strong in every registered theme", () => {
  for (const role of LINE)
    assert.equal(
      CORPORATE_THEME.illustration?.[role],
      undefined,
      `corporate writes no ${role}; it follows its default`,
    );
  for (const theme of [undefined, EVENT])
    for (const scheme of ["light", "dark"]) {
      const roles = content.illustrationRoles(scheme, theme);
      for (const role of LINE)
        assert.equal(
          roles[role],
          SHIPPED_BASE.tokens[scheme][SOURCE[role]],
          `${theme ? "event" : "corporate"} ${scheme} ${role}`,
        );
    }
});

test("the drawing palette stays seven roles; the line palette is apart from it", () => {
  for (const scheme of ["light", "dark"]) {
    assert.deepEqual(Object.keys(drawing.drawingPalette({ scheme })), SEVEN);
    assert.deepEqual(
      drawing.drawingLinePalette({ scheme }),
      filePalette.LINE_THEMES[scheme],
    );
    assert.deepEqual(
      drawing.drawingLinePalette({ scheme, profile: profiles.BRAND_PROFILE }),
      filePalette.LINE_THEMES[scheme],
    );
  }
});

test("on screen a line tone takes the theme's role; under the brand profile its screen token", async () => {
  const { resolveIllustrationTokens, resolvePrintTokens } = await load(
    "src/illustration/inline/tokens.ts",
  );
  for (const dark of [false, true]) {
    const scheme = dark ? "dark" : "light";
    const tokens = resolveIllustrationTokens(dark);
    const brand = resolveIllustrationTokens(dark, profiles.BRAND_PROFILE);
    for (const role of LINE) {
      assert.equal(tokens[role], SHIPPED_BASE.tokens[scheme][SOURCE[role]]);
      assert.equal(
        brand[role],
        `var(${SOURCE[role]}, ${filePalette.LINE_THEMES[scheme][role]})`,
      );
    }
  }
  assert.equal(resolvePrintTokens("plain")["ink-mark"], "var(--rule-strong)");
});
