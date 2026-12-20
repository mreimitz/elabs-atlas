// DG-604: the Colours and Type parts of a design system (server/managed/design-system-colours-type.mjs),
// pure, so no database. Colours: grouped by family and role group, light and dark side by side with
// HEX and OKLCH, a contrast measure against the ground the role is drawn on, used-by counts, the
// contrast-pairs matrix and the note of what differs from the base system. Type: families with
// weights, licence and download addresses, and the scale per surface.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { contrastRatio, parseColour } from "../../src/spec/colour-contrast.mjs";
import { mergeThemeLayers } from "../../src/spec/theme-resolution.mjs";
import {
  COLOUR_FAMILIES,
  DIAGRAM_TYPE_STEPS,
  DOCUMENT_TYPE_STEPS,
  coloursPart,
  oklchOf,
  resolveColour,
  typePart,
} from "../../server/managed/design-system-colours-type.mjs";
import { LEADING, TITLE_LEADING } from "../../server/managed/story-look.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const HASH = (digit) => `sha256:${digit.repeat(64)}`;
const base = mergeThemeLayers([]);
const theme = (layer) => mergeThemeLayers([{ origin: "theme", layer }]);
const corporate = theme({
  brand: {
    surface: { light: "#ffffff", dark: "#1b2028" },
    "surface-alt": { light: "#f2f3f5", dark: "#232a33" },
    "surface-dark": { light: "#272e38", dark: "#11151a" },
    ink: { light: "#3d434b", dark: "#d9dde2" },
    "ink-strong": { light: "#1f2328", dark: "#f2f3f5" },
    muted: { light: "#5f646a", dark: "#a3a9b1" },
    accent: { light: "#4f5a00", dark: "#b9cc4f" },
    highlight: "#d0e268",
  },
});
const rowsOf = (part, family = "brand") =>
  part.families.find((f) => f.id === family).groups.flatMap((g) => g.rows);
const row = (part, role) =>
  part.families
    .flatMap((f) => f.groups.flatMap((g) => g.rows))
    .find((r) => r.role === role);

test("colours: families in page order, each grouped by role group, light and dark side by side", () => {
  const part = coloursPart({ effective: corporate, baseEffective: base });
  assert.deepEqual(
    part.families.map((f) => f.id),
    COLOUR_FAMILIES.map((f) => f.id),
  );
  const brand = part.families[0];
  assert.equal(brand.label, "All");
  assert.equal(brand.count, rowsOf(part).length);
  assert.deepEqual(brand.groups.map((g) => g.id).slice(0, 3), [
    "surfaces",
    "text",
    "accents",
  ]);
  const surface = row(part, "brand.surface");
  assert.equal(surface.label, "Surface");
  assert.equal(surface.purpose, "Pages and slide backgrounds");
  assert.equal(surface.light.hex, "#ffffff");
  assert.equal(surface.dark.hex, "#1b2028");
  assert.equal(surface.drawnOn, null, "a ground is drawn on nothing");
  assert.equal(surface.contrast, null);
  assert.equal(row(part, "brand.surface-alt").label, "Surface, quiet");
});

test("colours: OKLCH is offered beside HEX and names the same colour", () => {
  const ink = row(coloursPart({ effective: corporate }), "brand.ink");
  assert.match(ink.light.oklch, /^oklch\(0\.\d+ 0\.\d+ \d+(\.\d)?\)$/);
  const back = parseColour(ink.light.oklch);
  const hex = parseColour(ink.light.hex);
  for (const channel of ["r", "g", "b"])
    assert.ok(Math.abs(back[channel] - hex[channel]) < 0.004, channel);
  assert.equal(oklchOf("#ffffff"), "oklch(1 0 0)");
  assert.equal(oklchOf("#00000080"), null, "translucent: no single colour");
  assert.equal(oklchOf("var(--primary)"), null);
});

test("colours: each row's contrast is measured on the ground it is drawn on, both modes", () => {
  const part = coloursPart({ effective: corporate });
  const ink = row(part, "brand.ink");
  assert.equal(ink.drawnOn, "brand.surface");
  assert.equal(ink.contrast.kind, "text");
  assert.equal(ink.contrast.threshold, 4.5);
  assert.equal(
    ink.contrast.light.ratio,
    Math.round(contrastRatio("#3d434b", "#ffffff") * 100) / 100,
  );
  assert.equal(
    ink.contrast.dark.ratio,
    Math.round(contrastRatio("#d9dde2", "#1b2028") * 100) / 100,
  );
  assert.equal(ink.contrast.light.passes, true);
  assert.equal(ink.contrast.level, "AAA");
  const accent = row(part, "brand.accent");
  assert.equal(accent.contrast.kind, "graphic");
  assert.equal(accent.contrast.level, "graphics");
  const highlight = row(part, "brand.highlight");
  assert.equal(highlight.drawnOn, "brand.surface-dark");
});

test("colours: a failing pair has no level and says it fails in that mode", () => {
  const pale = theme({ brand: { surface: "#ffffff", muted: "#eeeeee" } });
  const muted = row(coloursPart({ effective: pale }), "brand.muted");
  assert.equal(muted.contrast.light.passes, false);
  assert.equal(muted.contrast.level, null);
});

test("colours: a var() role is read through the scheme's tokens; colour-mix stays unmeasured", () => {
  assert.equal(
    resolveColour("var(--a)", { "--a": "var(--b)", "--b": "#123456" }),
    "#123456",
  );
  assert.equal(resolveColour("var(--missing)", {}), "var(--missing)");
  const loop = { "--a": "var(--b)", "--b": "var(--a)" };
  assert.match(resolveColour("var(--a)", loop), /^var\(/, "bounded");
  const part = coloursPart({ effective: base });
  // DG-618 made Base's second accent a literal; its link role still points at a token.
  const link = row(part, "brand.link");
  assert.equal(
    link.light.value,
    "var(--primary-text)",
    "the authored value stays",
  );
  assert.match(link.light.hex, /^#[0-9a-f]{6}$/);
  const strong = row(part, "brand.accent-strong");
  assert.match(strong.light.value, /^color-mix/);
  assert.equal(strong.light.hex, null);
  assert.equal(strong.contrast.light.ratio, null);
  assert.equal(strong.contrast.light.passes, null);
});

test("colours: the pairs matrix measures every text and graphic colour on every ground", () => {
  const { pairs } = coloursPart({ effective: corporate });
  assert.deepEqual(
    pairs.inks.map((i) => i.label),
    ["Ink", "Ink, strong", "Muted", "Accent", "Second", "Highlight"],
  );
  assert.deepEqual(
    pairs.grounds.map((g) => g.label),
    ["Surface", "Quiet", "Dark"],
  );
  assert.equal(pairs.cells.length, 18);
  const cell = pairs.cells.find(
    (c) => c.ink === "brand.highlight" && c.ground === "brand.surface-dark",
  );
  assert.equal(
    cell.light.ratio,
    Math.round(contrastRatio("#d0e268", "#272e38") * 100) / 100,
  );
  assert.equal(cell.light.passes, true, "a graphic needs 3:1");
  const pale = pairs.cells.find(
    (c) => c.ink === "brand.highlight" && c.ground === "brand.surface",
  );
  assert.equal(pale.light.passes, false);
});

test("colours: what differs from the base system replaces the word Overridden", () => {
  const part = coloursPart({
    effective: corporate,
    baseEffective: base,
    baseLabel: "Base",
  });
  assert.equal(row(part, "brand.ink").differs, true);
  assert.equal(row(part, "brand.link").differs, false);
  assert.equal(part.base.label, "Base");
  assert.equal(part.base.total, rowsOf(part).length);
  assert.equal(part.base.changed, rowsOf(part).filter((r) => r.differs).length);
  assert.ok(part.base.unchanged.includes("Link"));
  assert.ok(!part.base.unchanged.includes("Ink"));
  const self = coloursPart({ effective: base, baseEffective: null });
  assert.equal(self.base, null, "the base system differs from nothing");
  assert.ok(rowsOf(self).every((r) => r.differs === false));
  assert.equal(JSON.stringify(part).includes("Overridden"), false);
});

test("colours: used by counts the assets whose kind draws the role; surfaces and ink everywhere", () => {
  const usage = {
    total: 12,
    byKind: [
      { kind: "story", count: 5 },
      { kind: "document", count: 4 },
      { kind: "diagram", count: 3 },
    ],
  };
  const part = coloursPart({ effective: corporate, usage });
  assert.deepEqual(row(part, "brand.surface").usedBy, {
    count: 12,
    everywhere: true,
  });
  assert.deepEqual(row(part, "slide.ink").usedBy, {
    count: 5,
    everywhere: false,
  });
  assert.equal(row(part, "diagram.ground").usedBy.count, 3);
  const accent = row(part, "brand.accent").usedBy;
  assert.equal(accent.everywhere, false);
  assert.ok(accent.count >= 5 && accent.count <= 12);
  assert.equal(
    row(coloursPart({ effective: corporate }), "brand.accent").usedBy.count,
    0,
  );
});

test("type: families with weights, licence, source and a download address per file", () => {
  const effective = theme({
    fonts: { display: "Source Sans 3", body: "Source Sans 3, sans-serif" },
    typefaces: {
      "Source Sans 3": {
        licence: "SIL Open Font License 1.1",
        source: "Adobe",
        files: [
          { file: HASH("b"), weight: 700, style: "normal" },
          { file: HASH("a"), weight: 400, style: "normal" },
          { file: HASH("c"), weight: 400, style: "italic" },
        ],
      },
    },
  });
  const part = typePart({ effective });
  assert.deepEqual(
    part.families.map((f) => [f.role, f.label, f.family]),
    [
      ["heading", "Headings", "Source Sans 3"],
      ["body", "Text", "Source Sans 3"],
    ],
  );
  const heading = part.families[0];
  assert.deepEqual(
    heading.weights.map((w) => `${w.name} ${w.weight} ${w.style}`),
    ["Regular 400 italic", "Regular 400 normal", "Bold 700 normal"],
  );
  assert.equal(heading.embedded, true);
  assert.equal(heading.system, false);
  assert.equal(heading.licence, "SIL Open Font License 1.1");
  assert.equal(heading.source, "Adobe");
  assert.deepEqual(heading.downloads[0], {
    weight: 700,
    style: "normal",
    url: `/api/v1/theme-fonts?font=${HASH("b")}`,
  });
  const plain = typePart({ effective: base });
  assert.equal(plain.families[0].system, true);
  assert.equal(plain.families[0].embedded, false);
  assert.deepEqual(plain.families[0].downloads, []);
});

test("type: the scale covers slides (from the story design), documents and diagrams", () => {
  const part = typePart({
    effective: base,
    slides: {
      scale: { display: 88, title: 44, subtitle: 24, body: 16 },
      fonts: { weights: { bold: 600, regular: 400 } },
    },
  });
  assert.deepEqual(part.surfaces, ["slides", "documents", "diagrams"]);
  const title = part.scale.find((s) => s.id === "slide-title");
  assert.deepEqual(
    [title.label, title.size, title.unit, title.weight, title.surface],
    ["Slide title", 44, "px", 600, "slides"],
  );
  assert.ok(title.leading > title.size);
  const display = part.scale.find((s) => s.id === "slide-display");
  assert.deepEqual(
    [display.label, display.size, display.leading, display.weight],
    ["Slide display", 88, Math.round(88 * 1.15), 600],
    "the cover and divider title leads like a title",
  );
  const subtitle = part.scale.find((s) => s.id === "slide-subtitle");
  assert.deepEqual(
    [subtitle.label, subtitle.size, subtitle.leading, subtitle.weight],
    ["Slide subtitle", 24, Math.round(24 * TITLE_LEADING), 600],
    "the subtitle leads like the title, as story-look.mjs draws it",
  );
  assert.notEqual(
    Math.round(24 * TITLE_LEADING),
    Math.round(24 * LEADING.slide),
    "the check tells the two leadings apart at this size",
  );
  const card = typePart({
    effective: base,
    slides: { scale: { "card-title": 20 }, fonts: {} },
  }).scale.find((s) => s.id === "slide-card-title");
  assert.deepEqual(
    [card.label, card.size, card.leading, card.weight],
    ["Slide card title", 20, Math.round(20 * 1.25), 400],
  );
  assert.ok(part.scale.some((s) => s.surface === "documents"));
  assert.ok(part.scale.some((s) => s.surface === "diagrams"));
  assert.equal(
    part.scale.filter((s) => s.surface === "slides").length,
    4,
    "only the steps the design names",
  );
  const none = typePart({ effective: base, slides: null });
  assert.equal(none.scale.filter((s) => s.surface === "slides").length, 0);
});

test("type: the document steps equal the whitepaper stylesheet", async () => {
  const css = await readFile(
    `${root}src/managed/document-export/designs/whitepaper.css`,
    "utf8",
  );
  const block = (selector) => {
    const at = css.indexOf(selector);
    assert.ok(at >= 0, selector);
    const body = css.slice(css.indexOf("{", at), css.indexOf("}", at));
    return {
      size: Number(/font-size:\s*([\d.]+)pt/.exec(body)?.[1]),
      ratio: Number(/line-height:\s*([\d.]+);/.exec(body)?.[1]),
      weight: Number(/font-weight:\s*(\d+)/.exec(body)?.[1] ?? 400),
    };
  };
  const expected = {
    "document-title": block('[data-slot="document-print-title"] {'),
    "document-heading-1": block('[data-slot="document-print-body"]\n  h3 {'),
    "document-heading-2": block('[data-slot="document-print-body"]\n  h4 {'),
    "document-body": block('[data-slot="document-print-body"] {'),
  };
  for (const step of DOCUMENT_TYPE_STEPS)
    assert.deepEqual(
      { size: step.size, ratio: step.ratio, weight: step.weight },
      expected[step.id],
      step.id,
    );
});

test("type: the diagram steps equal the tree family's text", async () => {
  const source = await readFile(
    `${root}src/layout/families/tree-model.ts`,
    "utf8",
  );
  const of = (name) => {
    const m = new RegExp(
      `${name}: \\{ fontSize: (\\d+), lineHeight: (\\d+), fontWeight: (\\d+) \\}`,
    ).exec(source);
    assert.ok(m, name);
    return { size: Number(m[1]), leading: Number(m[2]), weight: Number(m[3]) };
  };
  const [label, text] = DIAGRAM_TYPE_STEPS;
  assert.deepEqual(
    { size: label.size, leading: label.leading, weight: label.weight },
    of("label"),
  );
  assert.deepEqual(
    { size: text.size, leading: text.leading, weight: text.weight },
    of("body"),
  );
});

test("parts are plain JSON", () => {
  const colours = coloursPart({ effective: corporate, baseEffective: base });
  const type = typePart({ effective: corporate });
  assert.deepEqual(JSON.parse(JSON.stringify(colours)), colours);
  assert.deepEqual(JSON.parse(JSON.stringify(type)), type);
});
