/**
 * DG-386: a story's stamp word (front matter `stamp: Draft`) is drawn on every slide in the
 * design's stamp place, the fixed zone whose `text` is `confidentiality`. No stamp unless the
 * story names one (owner decision 2026-11-23).
 *
 * - The compiler carries the trimmed word onto every compiled slide and the story's `meta`; a
 *   value that is not one line of text is L-001, one over 40 characters L-004, both errors.
 * - `renderSlide` draws it in that zone on every slide; without the key the zone stays empty; a
 *   design without such a zone draws no stamp.
 * - `setFrontmatter` sets and removes it and refuses what the compiler would refuse.
 * - `exportStamp` reads it for a story PDF's export record.
 * - Measured rule: in the default design (the neutral pack's corporate story design), the stamp
 *   zone of every layout lies outside every content region of that layout.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-stamp.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { sampleDesign } from "./helpers/presentation-brand.mjs";
import contract from "../../tests/fixtures/presentation-contract/corporate.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { renderSlide } from "../../server/managed/story-render.mjs";
import { fixedFor } from "../../server/managed/story-look.mjs";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import { exportStamp } from "../../server/managed/export-records.mjs";
import {
  STORY_STAMP_MAX,
  stampProblem,
  storyStamp,
} from "../../server/managed/story-stamp.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { setFrontmatter } = (
  await runnerImport(`${root}src/spec/story-ops/slide-ops.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const manifest = await sampleDesign();

/** A three-slide story; `stamp` is the front matter line's value text, or none. */
const story = (stamp) =>
  [
    "---",
    "kind: customer-pitch",
    "template: corporate",
    'title: "Stamped"',
    'customer: ""',
    ...(stamp === undefined ? [] : [`stamp: ${stamp}`]),
    "---",
    "",
    "--- {#s-cover layout=cover}",
    "# Stamped story",
    "",
    "--- {#s-why layout=title-content}",
    "# Why ==now==",
    "Because.",
    "",
    "--- {#s-end layout=end}",
    "::slot{name=cta}",
    "Questions?",
    "",
  ].join("\n");

const errors = (result, code) =>
  result.diagnostics.filter(
    (d) =>
      d.code === code && d.severity === "error" && /stamp/i.test(d.message),
  );
const zoneText = (html, zone) => {
  const match = new RegExp(
    `<div class="pr-fixed-${zone}" data-zone="${zone}">([^<]*)</div>`,
  ).exec(html);
  return match ? match[1] : null;
};

test("compile: the stamp is carried onto every slide and the story's meta, trimmed", () => {
  const result = compilePresentation(story('"  Draft "'), contract);
  assert.deepEqual(
    result.diagnostics.filter((d) => d.severity === "error"),
    [],
  );
  assert.equal(result.tree.slides.length, 3);
  for (const slide of result.tree.slides) assert.equal(slide.stamp, "Draft");
  assert.equal(result.tree.meta.stamp, "Draft");
});

test("compile: without the key no slide and no meta carries a stamp", () => {
  const result = compilePresentation(story(), contract);
  for (const slide of result.tree.slides)
    assert.equal(Object.hasOwn(slide, "stamp"), false);
  assert.equal(Object.hasOwn(result.tree.meta, "stamp"), false);
});

test("compile: a stamp that is not one line of text is L-001", () => {
  for (const value of [
    '""',
    '"   "',
    "[Draft]",
    "42",
    "true",
    '"Draft\\nCopy"',
  ]) {
    const result = compilePresentation(story(value), contract);
    assert.equal(errors(result, "L-001").length, 1, value);
    for (const slide of result.tree.slides)
      assert.equal(Object.hasOwn(slide, "stamp"), false, value);
  }
});

test("compile: a stamp over 40 characters is L-004; exactly 40 is fine", () => {
  const long = compilePresentation(story("x".repeat(41)), contract);
  const [over] = errors(long, "L-004");
  assert.ok(over, "an L-004 error");
  assert.match(over.message, /41 characters; the budget is 40/);
  const fits = compilePresentation(story("x".repeat(40)), contract);
  assert.deepEqual(errors(fits, "L-004"), []);
  assert.equal(fits.tree.slides[0].stamp, "x".repeat(40));
});

test("render: every slide draws the stamp in the stamp zone; none without the key", () => {
  const stamped = compilePresentation(story("Confidential"), contract).tree;
  for (const slide of stamped.slides) {
    const html = renderSlide(slide, manifest, {});
    assert.equal(zoneText(html, "confidentiality"), "Confidential", slide.id);
  }
  const plain = compilePresentation(story(), contract).tree;
  for (const slide of plain.slides) {
    const html = renderSlide(slide, manifest, {});
    assert.equal(zoneText(html, "confidentiality"), "", slide.id);
  }
});

test("render: the stamp is text, never markup", () => {
  const tree = compilePresentation(story('"<b>Draft</b> & co"'), contract).tree;
  const html = renderSlide(tree.slides[0], manifest, {});
  assert.equal(
    zoneText(html, "confidentiality"),
    "&lt;b&gt;Draft&lt;/b&gt; &amp; co",
  );
});

test("render: a design without a stamp zone draws no stamp", () => {
  const bare = structuredClone(manifest);
  for (const [name, zone] of Object.entries(bare.fixed))
    if (zone.text === "confidentiality") delete bare.fixed[name];
  const tree = compilePresentation(story("Draft"), contract).tree;
  for (const slide of tree.slides) {
    const html = renderSlide(slide, bare, {});
    assert.doesNotMatch(html, /Draft/, slide.id);
  }
});

test("stamp rule: one line of text of at most 40 characters", () => {
  assert.equal(STORY_STAMP_MAX, 40);
  assert.equal(stampProblem("Draft"), null);
  assert.equal(stampProblem(" Draft "), null);
  assert.equal(stampProblem("x".repeat(40)), null);
  assert.equal(stampProblem("x".repeat(41)), "too-long");
  // Code points, not UTF-16 units.
  assert.equal(stampProblem("🔒".repeat(40)), null);
  for (const value of ["", "  ", "a\nb", "a\tb", "a b", 1, null, ["x"]])
    assert.equal(stampProblem(value), "not-text", JSON.stringify(value));
  assert.equal(storyStamp(" Draft "), "Draft");
  assert.equal(storyStamp("x".repeat(41)), null);
  assert.equal(storyStamp(undefined), null);
});

test("setFrontmatter: sets, replaces and removes the stamp", () => {
  const set = setFrontmatter(story(), { set: { stamp: "Draft" } });
  assert.equal(set.ok, true, JSON.stringify(set));
  assert.match(set.text, /^stamp: "Draft"$/m);
  assert.equal(
    compilePresentation(set.text, contract).tree.meta.stamp,
    "Draft",
  );
  const changed = setFrontmatter(set.text, { set: { stamp: "Confidential" } });
  assert.equal(changed.ok, true);
  assert.match(changed.text, /^stamp: "Confidential"$/m);
  assert.doesNotMatch(changed.text, /Draft/);
  const removed = setFrontmatter(changed.text, { unset: ["stamp"] });
  assert.equal(removed.ok, true);
  assert.equal(removed.text, story());
});

test("setFrontmatter: refuses a stamp the compiler would refuse, changing nothing", () => {
  for (const [value, message] of [
    ["", /one line of text/],
    ["  ", /one line of text/],
    ["Draft\ncopy", /one line of text/],
    [7, /one line of text/],
    ["x".repeat(41), /at most 40 characters/],
  ]) {
    const result = setFrontmatter(story(), { set: { stamp: value } });
    assert.equal(result.ok, false, JSON.stringify(value));
    assert.equal(result.reason, "invalid-value");
    assert.match(result.message, message);
  }
});

test("exportStamp: the export record's stamp is the compiled word, or null", () => {
  assert.equal(exportStamp(story("Draft")), "Draft");
  assert.equal(exportStamp(story('" Confidential "')), "Confidential");
  assert.equal(exportStamp(story()), null);
  assert.equal(exportStamp(story("x".repeat(41))), null);
  assert.equal(exportStamp(story("[a]")), null);
  assert.equal(exportStamp("no front matter"), null);
  assert.equal(exportStamp(null), null);
});

test("measured: in the default design the stamp lies outside every content region of every layout", () => {
  const file = `${root}pack/neutral/workspace/templates/corporate.story-template.yaml`;
  const { manifest: design, diagnostics } = parseTemplate(
    readFileSync(file, "utf8"),
  );
  assert.ok(design, JSON.stringify(diagnostics));
  const overlaps = (a, b) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const layouts = Object.entries(design.layouts);
  assert.ok(layouts.length > 10, "the default design's layouts");
  let measured = 0;
  const overdrawn = [];
  for (const [layoutId, layout] of layouts) {
    const stamps = Object.entries(fixedFor(design, layoutId)).filter(
      ([, zone]) => zone.text === "confidentiality",
    );
    assert.equal(stamps.length, 1, `${layoutId} has one stamp place`);
    const [[, zone]] = stamps;
    assert.ok(
      zone.y + zone.h <= design.canvas.height,
      `${layoutId}: the stamp is on the canvas`,
    );
    for (const [region, def] of Object.entries(layout.regions ?? {})) {
      if (!def.at) continue;
      // A full-bleed figure covering the whole canvas leaves no place outside it: the stamp is
      // drawn over it, as the page number and footnote are.
      if (
        def.type === "image" &&
        def.at.x <= 0 &&
        def.at.y <= 0 &&
        def.at.w >= design.canvas.width &&
        def.at.h >= design.canvas.height
      ) {
        overdrawn.push(`${layoutId}.${region}`);
        continue;
      }
      measured += 1;
      assert.equal(
        overlaps(zone, def.at),
        false,
        `${layoutId}.${region} ${JSON.stringify(def.at)} meets the stamp ${JSON.stringify(zone)}`,
      );
    }
  }
  // Every region of the default design has its box: 31 measured, one full-bleed figure.
  assert.equal(measured, 31);
  assert.deepEqual(overdrawn, ["image.image"]);
});
