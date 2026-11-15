/**
 * DG-293 map cards (owner directive 2026-11-07: the studio mockup's card is the minimum): the
 * card's anatomy per scene kind, decided by src/story-studio/card-preview.ts from the scene's
 * own data, and the card geometry the map lays out with.
 *
 * - Geometry: a 292×316 card of a 36px head, a 164px (16:9) preview band, a 74px copy block and a
 *   41px action row; the map's steps keep a 160px column gap and a 96px row gap for the down pill.
 * - Anatomy: a slide draws its kicker, title and lede and names its layout and builds; a diagram
 *   draws its step names round the focal box; a demo names its host; an image or video a glyph;
 *   a section names its ownership and scene count.
 * - A restricted card leaks nothing: no title, preview, summary or ownership.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const model = await server.ssrLoadModule("/src/story-studio/studio-model.ts");
const cards = await server.ssrLoadModule("/src/story-studio/card-preview.ts");
const source = await server.ssrLoadModule("/server/managed/story-source.mjs");
const fixtures = await server.ssrLoadModule(
  "/tests/story-player/studio-harness/map-fixtures.ts",
);
const { readStudio, CARD, CARD_ROWS, STEP } = model;
const { sceneFace, sectionFace, OWNERSHIP_NAMES } = cards;
const { parsePresentation } = source;

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const MIXED = read("tests/fixtures/stories/minimal-mixed.md");
const STRESS = fixtures.stress();

function faces(text, restricted = false) {
  const m = readStudio(text);
  const slides = parsePresentation(text).slides;
  const byId = {};
  for (const scene of m.story.scenes)
    byId[scene.id] = sceneFace(m, slides, scene, restricted);
  return { m, slides, byId };
}

test("a shared section still being read has no number and no count yet", () => {
  const m = readStudio(MIXED);
  const section = { id: "sec-linked", kind: "linked", link: "ws/x#y" };
  const reading = sectionFace(m, section, 0, { state: "reading" });
  // N3 (round 2): the card draws a skeleton title; screen readers and sentences hear its kind.
  assert.equal(reading.reading, true);
  assert.equal(reading.title, "Shared section");
  assert.equal(reading.caption, "Reading…");
  assert.doesNotMatch(reading.title, /no title/);
});

test("the card is 292×316 with a 16:9 preview band, and the map's gaps follow it", () => {
  assert.deepEqual({ ...CARD }, { width: 292, height: 316 });
  assert.deepEqual({ ...CARD_ROWS }, { head: 36, preview: 164, copy: 74 });
  // The action row and the card's 1px border take what is left: 41px plus 1px (the browser
  // test measures the rows themselves).
  assert.equal(
    CARD.height - CARD_ROWS.head - CARD_ROWS.preview - CARD_ROWS.copy,
    42,
  );
  // 209: the row pill "Continue · <title>" fits for titles up to about 24 characters, with
  // 12px clear of both cards (lead decision M1, 2026-11-08; the map browser test measures it).
  assert.equal(STEP.x - CARD.width, 209);
  assert.equal(STEP.y - CARD.height, 96);
});

test("a diagram card draws its step names round the focal box", () => {
  const { byId } = faces(STRESS);
  const diagram = byId["s-02"];
  assert.equal(diagram.typeName, "Diagram");
  assert.equal(diagram.ownership, "live");
  assert.equal(OWNERSHIP_NAMES[diagram.ownership], "Live asset");
  // The first step is the centre (focal) box.
  assert.deepEqual(diagram.preview, {
    kind: "diagram",
    boxes: ["Engine", "Sources", "Answers"],
  });
  assert.equal(diagram.caption, "Technical lens · 3 steps");
  assert.equal(byId["s-04"].preview.kind, "diagram");
});

test("a demo card names its host; an image or video card a glyph", () => {
  const { m, slides, byId } = faces(MIXED);
  assert.deepEqual(byId["sc-demo"].preview, {
    kind: "demo",
    host: "example.invalid",
  });
  assert.equal(byId["sc-demo"].caption, "example.invalid");
  assert.equal(byId["sc-demo"].ownership, "local");
  assert.deepEqual(byId["sc-detail"].preview, {
    kind: "media",
    media: "image",
  });
  assert.equal(
    byId["sc-detail"].caption,
    "Lineage from the source to the chart",
  );
  const video = sceneFace(
    m,
    slides,
    {
      id: "sc-clip",
      type: "video",
      title: "A clip",
      entry: { ref: "ws/clip", start: 75, end: 90 },
      beats: [],
    },
    false,
  );
  assert.deepEqual(video.preview, { kind: "media", media: "video" });
  assert.equal(video.caption, "1:15–1:30");
});

test("a section card names its ownership and its scene count", () => {
  const branch = fixtures.BRANCH;
  const m = readStudio(branch);
  const core = m.story.sections.find((s) => s.id === "se-core");
  const face = sectionFace(m, core, 4);
  assert.equal(face.type, "section");
  assert.equal(face.title, "The core");
  assert.equal(face.ownership, "local");
  assert.equal(face.caption, "4 stops");
  assert.equal(sectionFace(m, core, 1).caption, "1 stop");
  assert.equal(
    sectionFace(m, { ...core, kind: "linked" }, 2).ownership,
    "shared",
  );
});

test("a slide without a title is named by its first text, then its layout, never its id or place", () => {
  const text = [
    "---",
    "kind: customer-pitch",
    "title: Titles",
    "---",
    "--- {#s-text layout=title-content}",
    "::content",
    "Only a sentence here",
    "::",
    "--- {#s-none layout=title-content}",
    "--- {#s-heading}",
    "# A heading",
  ].join("\n");
  const m = readStudio(text);
  assert.equal(model.titleOf(m, "s-heading"), "A heading");
  assert.equal(model.titleOf(m, "s-text"), "Only a sentence here");
  assert.equal(model.titleOf(m, "s-none"), "Title content");
  for (const id of ["s-text", "s-none", "s-heading"])
    assert.doesNotMatch(model.titleOf(m, id), /^s-|^Stop \d|^Slide \d|^\d/);
  // A shared section's scene is the source's, not this story's: its slide's text still names it.
  const { slides } = parsePresentation(text);
  assert.equal(
    sceneFace(m, slides, { id: "s-text", type: "slide", beats: [] }, false)
      .title,
    "Only a sentence here",
  );
});
