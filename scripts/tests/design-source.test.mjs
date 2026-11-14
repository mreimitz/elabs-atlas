// DG-325: the hosted Design read screens draw the stored designs, never the DG-322 fixtures.
// A stored story design's master zones and layouts become the story design editor's model, a
// stored document design's family, contents page and zones the document design read screen's
// settings, and the area's loader gives each entry its document so its card opens the read
// screen at `#m/design/<section>/<document id>`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import { parseDesignCatalog } from "../../server/managed/design-catalog.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, { plugins: [atlasPack()] });
after(() => server.close());
const source = await server.ssrLoadModule("/src/design/design-source.ts");
const { PLAIN_DOCUMENT_DESIGN, WHITEPAPER_DOCUMENT_DESIGN } =
  await import("../../src/themes/corporate/document-designs.mjs");

test("a story design without positions draws nothing it cannot place", () => {
  assert.deepEqual(source.storyModelOf({}), { master: [], layouts: [] });
  const model = source.storyModelOf({
    defaultSurface: "dark",
    fixed: { logo: { x: 1, y: 2 } },
    layouts: { plain: { regions: { body: { type: "markdown" } } } },
  });
  assert.deepEqual(model, {
    master: [],
    layouts: [{ name: "plain", title: "Plain", dark: true, regions: [] }],
  });
});

test("a stored document design's settings name its layout, contents page and zones", () => {
  assert.deepEqual(source.documentSettingsOf(PLAIN_DOCUMENT_DESIGN), [
    { label: "Layout", value: "Plain" },
    { label: "Contents page", value: "On" },
    { label: "Cover logo", value: "Primary logo, on the cover, top left" },
  ]);
  assert.deepEqual(source.documentSettingsOf(WHITEPAPER_DOCUMENT_DESIGN), [
    { label: "Layout", value: "Whitepaper" },
    { label: "Contents page", value: "Off" },
    { label: "Cover logo", value: "Primary logo, on the cover, top left" },
    {
      label: "Cover art",
      value: "Streak light artwork, on the cover, right middle",
    },
    {
      label: "Chapter art",
      value: "Data lines artwork, on the chapter, bottom right",
    },
  ]);
});

test("a stored document design's look keeps every zone's placement for the pictures", () => {
  const plain = source.documentLookOf(PLAIN_DOCUMENT_DESIGN);
  assert.equal(plain.contents, true);
  assert.deepEqual(
    plain.zones.map((zone) => [zone.content, zone.on, zone.anchor]),
    [["logo", "cover", "top-left"]],
  );
  const whitepaper = source.documentLookOf(WHITEPAPER_DOCUMENT_DESIGN);
  assert.equal(whitepaper.contents, false);
  assert.deepEqual(
    whitepaper.zones
      .filter((zone) => zone.content === "art")
      .map((zone) => [zone.piece, zone.on, zone.anchor]),
    [
      ["streak-light", "cover", "right-middle"],
      ["data-lines", "chapter", "bottom-right"],
    ],
  );
});

// Walk screenshot 2026-11-08: the overview's Artwork card drew blank grey on stored data. The
// catalog's pieces were all "Line art" (its `background` family was not mapped) and the mosaic
// looked its logos up by the fixtures' IDs, so it found no cover and no logo to draw.
// The base catalog has no slide piece and no logo: the slide master's kinds are read on sample
// pieces beside the base ones. The organization's own slide pieces keep their exact checks in a
// pack check (pack/<id>/checks/design-source.test.mjs).
const SAMPLE_PIECES = `
sample-cover:
  name: Sample cover, full width
  description: A cover background under the whole width.
  family: background
  anchor: right-middle
  bleed: true
  size: 1
  tone: light
  tags: [slide, cover]
  source: "Sample piece of design-source.test.mjs"
  curated: false
sample-cover-panel:
  name: Sample cover, panel
  description: A cover background on the right half.
  family: background
  anchor: right-middle
  bleed: true
  size: 0.48
  tone: light
  tags: [slide, cover]
  source: "Sample piece of design-source.test.mjs"
  curated: false
sample-divider:
  name: Sample divider
  description: A section divider background.
  family: background
  anchor: right-middle
  bleed: true
  size: 1
  tone: light
  tags: [slide, divider]
  source: "Sample piece of design-source.test.mjs"
  curated: false
sample-appendix:
  name: Sample appendix
  description: The appendix background, dark.
  family: background
  anchor: right-middle
  bleed: true
  size: 1
  tone: dark
  tags: [slide, appendix]
  source: "Sample piece of design-source.test.mjs"
  curated: false
sample-agenda:
  name: Sample agenda band
  description: The agenda's band on the left.
  family: background
  anchor: left-middle
  bleed: true
  size: 0.23
  tone: light
  tags: [slide, agenda]
  source: "Sample piece of design-source.test.mjs"
  curated: false
sample-logo:
  name: Sample logo
  description: The logo of light layouts.
  family: logo
  anchor: bottom-left
  bleed: false
  size: 0.07
  tone: light
  tags: [slide, logo]
  source: "Sample piece of design-source.test.mjs"
  curated: false
sample-logo-dark:
  name: Sample logo, dark
  description: The logo of dark layouts.
  family: logo
  anchor: bottom-left
  bleed: false
  size: 0.07
  tone: dark
  tags: [slide, logo]
  source: "Sample piece of design-source.test.mjs"
  curated: false
sample-contrail:
  name: Sample contrail
  description: Streaks along the top edge, dense end flush right.
  family: streak
  anchor: top-right
  bleed: true
  size: 0.82
  tone: light
  tags: [slide, contrail]
  source: "Sample piece of design-source.test.mjs"
  curated: false
`;

const ORDER = ["Cover", "Divider", "Logo", "Line art", "Band", "Wash"];
/** Covers, dividers, logos, line art, bands, wash; then by name. No count the read does not return. */
const assertKindOrder = (artwork) => {
  const ranks = artwork.map((piece) => ORDER.indexOf(piece.kind));
  assert.deepEqual(
    ranks,
    [...ranks].sort((a, b) => a - b),
  );
  assert.ok(!ranks.includes(-1));
  for (const piece of artwork) assert.equal(piece.usedBy, undefined);
};

test("the catalog's pieces keep their kind, and the overview's mosaic finds a cover and both logos", async () => {
  const { DESIGN_PIECES } = await server.ssrLoadModule(
    "/src/catalog/design-catalog.ts",
  );
  const model = await server.ssrLoadModule("/src/design/design-model.ts");
  const fixtures = await server.ssrLoadModule("/src/design/design-fixtures.ts");
  // The release's catalog (the base pieces and the active pack's) in order, every kind known.
  const stored = source.artworkOf(DESIGN_PIECES);
  assertKindOrder(stored);
  const read = parseDesignCatalog(
    `${readFileSync(join(root, "catalog/design.yaml"), "utf8")}${SAMPLE_PIECES}`,
  );
  assert.deepEqual(read.problems, []);
  const artwork = source.artworkOf(read.entries);
  const kind = (id) => artwork.find((piece) => piece.id === id)?.kind;
  assert.equal(kind("sample-cover"), "Cover");
  assert.equal(kind("sample-divider"), "Divider");
  assert.equal(kind("sample-logo"), "Logo");
  assert.equal(kind("sample-logo-dark"), "Logo");
  assert.equal(kind("wash-corner"), "Wash");
  assert.equal(kind("sample-appendix"), "Divider");
  assert.equal(kind("sample-agenda"), "Band");
  assert.equal(kind("streak-light"), "Line art");
  assertKindOrder(artwork);
  // A background piece under the whole width is a panel, at its catalog share and anchor.
  const placed = (id) => {
    const piece = artwork.find((entry) => entry.id === id);
    return [piece?.anchor, piece?.panelShare];
  };
  assert.deepEqual(placed("sample-cover-panel"), ["right-middle", 0.48]);
  assert.deepEqual(placed("sample-agenda"), ["left-middle", 0.23]);
  assert.deepEqual(placed("wash-corner"), ["top-right", 0.6]);
  assert.deepEqual(placed("sample-cover"), ["right-middle", undefined]);
  assert.deepEqual(placed("streak-left"), ["left-middle", undefined]);
  assert.deepEqual(placed("sample-logo"), ["bottom-left", undefined]);
  // A contrail is a streak drawn as a slide draws it: a panel, on white, mirrored.
  const contrail = artwork.find((piece) => piece.id === "sample-contrail");
  assert.equal(contrail?.panelShare, 0.82);
  assert.equal(contrail?.mirrored, true);
  assert.equal(contrail?.ground, undefined);
  assert.equal(
    artwork.filter((piece) => piece.mirrored).length,
    1,
    "only the contrail is mirrored",
  );
  // Named by what they draw: the catalog's name, not a number after a position.
  const label = (id) => artwork.find((piece) => piece.id === id)?.label;
  assert.equal(label("sample-cover"), "Sample cover, full width");
  assert.equal(label("sample-cover-panel"), "Sample cover, panel");
  const mosaic = model.artworkMosaic(artwork);
  assert.equal(mosaic.lead?.id, "sample-cover");
  assert.deepEqual(
    mosaic.side.map((piece) => piece.id),
    ["sample-logo-dark", "sample-logo"],
  );
  // The prototype's fixtures draw the same mosaic as before.
  const prototype = model.artworkMosaic(fixtures.ARTWORK);
  assert.equal(prototype.lead?.id, "cover-a");
  assert.deepEqual(
    prototype.side.map((piece) => piece.id),
    ["logo-inverse", "logo"],
  );
});
