// DG-433 (RS-37): the deck-rebuild fixture design and its 20-slide story. The design validates,
// the story compiles against it with no diagnostics, and every slide renders the parts the
// reference deck needs (positioned cards, panels, arrows, legend, tables, chevron steps) through
// issued classes only.
// Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-deck-rebuild.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  contractFromManifest,
  parseTemplate,
  validateTemplate,
} from "../../server/managed/story-template.mjs";
import {
  presentationStylesheet,
  renderSlide,
} from "../../server/managed/story-render.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";

const root = new URL("../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

const designText = await read(
  "tests/fixtures/design/deck-rebuild.story-template.yaml",
);
const storyText = await read("tests/fixtures/story/deck-rebuild.story.md");
// The hosted contract lists the engine's icon inventory; the lucide names stand in for it.
const lucide = [
  ...(await read("src/icons/lucide-names.ts")).matchAll(
    /^\s+"([a-z0-9-]+)",$/gm,
  ),
].map((match) => match[1]);

const { manifest: design, diagnostics: parseDiagnostics } =
  parseTemplate(designText);
const result = compilePresentation(
  storyText,
  contractFromManifest(design, { icons: { lucide } }),
  null,
);
const slides = result.tree?.slides ?? [];
const html = slides.map((slide) => renderSlide(slide, design));
const slide = (n) => html[n - 1];
const count = (text, pattern) => (text.match(pattern) ?? []).length;

test("the fixture design parses and validates with no diagnostics", () => {
  assert.deepEqual(parseDiagnostics, []);
  assert.ok(design, "the design has a manifest");
  assert.deepEqual(validateTemplate(design), []);
});

test("the fixture story compiles to 20 slides with no diagnostics", () => {
  assert.ok(lucide.length > 50, "the lucide inventory was read");
  assert.deepEqual(
    result.diagnostics.map((d) => [d.severity, d.code, d.message]),
    [],
  );
  assert.equal(slides.length, 20);
  assert.deepEqual(
    slides.map((s) => s.layout),
    [
      "cover",
      "title-content",
      "section",
      "title-content",
      "title-content",
      "title-content",
      "title-content",
      "title-content",
      "title-content",
      "title-content-light",
      "title-content",
      "section-mirrored",
      "title-content",
      "title-content",
      "title-content-light",
      "title-content",
      "title-content-light",
      "title-content",
      "title-content",
      "end",
    ],
  );
});

test("every slide renders, on the surface the story asks for", () => {
  const surfaces = html.map((h) => /data-surface="(\w+)"/.exec(h)?.[1]);
  assert.deepEqual(surfaces, [
    "dark",
    "light",
    "dark",
    "dark",
    "dark",
    "dark",
    "dark",
    "dark",
    "dark",
    "light",
    "light",
    "light",
    "dark",
    "light",
    "light",
    "light",
    "light",
    "light",
    "dark",
    "light",
  ]);
  for (const [i, h] of html.entries())
    assert.match(
      h,
      new RegExp(`data-slide="s-${String(i + 1).padStart(2, "0")}"`),
    );
});

test("the card slides place their cards in positioned boxes with the design's looks", () => {
  assert.equal(count(slide(2), /data-box="true"/g), 6);
  assert.equal(count(slide(2), /data-look="inline"/g), 6);
  assert.equal(count(slide(16), /data-look="marked"/g), 6);
  assert.equal(count(slide(11), /data-look="inline"/g), 4);
  assert.equal(count(slide(6), /data-look="kicker"/g), 3);
  assert.equal(count(slide(14), /data-look="inline-large"/g), 3);
  assert.match(
    slide(14),
    /data-primitive="callout" data-look="kicker"[^>]*><div data-part="kicker">/,
  );
  assert.equal(count(slide(18), /data-box="true"/g), 2);
});

test("the diagram slides use the issued panels, fills, arrows and legend", () => {
  assert.equal(count(slide(4), /class="pr-group[ "]/g), 6);
  assert.equal(count(slide(4), /data-legend=/g), 6);
  assert.match(slide(4), /class="u-legend"/);
  assert.ok(count(slide(5), /u-arrow-/g) >= 5);
  assert.match(slide(5), /u-arrow-both/);
  assert.match(slide(13), /u-arrow-both-v/);
  assert.match(slide(4), /pr-outline-dashed-paper/);
});

test("the table slides render header and body rows, and the step slide four chevron steps", () => {
  assert.equal(count(slide(10), /<tr/g), 10);
  assert.equal(count(slide(15), /<tr/g), 6);
  assert.equal(count(slide(17), /<tr/g), 7);
  assert.match(slide(19), /data-primitive="step-list" data-look="chevron"/);
  assert.equal(count(slide(19), /data-part="date"/g), 4);
});

test("the stylesheet issues every class the story uses", () => {
  const css = presentationStylesheet(design);
  const used = new Set(
    [...storyText.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(" ")),
  );
  const missing = [...used].filter(
    (name) => !new RegExp(`\\.${name}(?![\\w-])`).test(css),
  );
  assert.deepEqual(missing, []);
});

test("the story authors no colour, inline style or inline SVG", () => {
  assert.doesNotMatch(storyText, /#[0-9a-f]{3,8}\b/i);
  assert.doesNotMatch(storyText, /\bstyle=/);
  assert.doesNotMatch(storyText, /<svg/i);
});
