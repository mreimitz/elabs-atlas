// DG-605: the artwork and logos parts of a design system, and the "logo variant missing" rule.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_ARTWORK_PIECES,
  MAX_COLOUR_SVG_BYTES,
  artworkPart,
  decorationSlugs,
  logoVariantHealthItems,
  logosPart,
  svgColours,
  zoneArtSlugs,
} from "../../server/managed/design-system-artwork-logos.mjs";

const hash = (c) => `sha256:${c.repeat(64)}`;
const effective = {
  logos: { primary: "mark", inverse: "mark-dark" },
  artwork: {
    mark: { image: hash("a"), format: "svg", kind: "logo", tone: "light" },
    "mark-dark": {
      image: hash("b"),
      format: "png",
      kind: "logo",
      tone: "dark",
      label: "Mark on dark",
    },
    arcs: {
      image: hash("c"),
      format: "svg",
      kind: "element",
      anchor: "top-right",
      bleed: true,
      tone: "any",
    },
    "data-lines": {
      image: hash("d"),
      format: "svg",
      tone: "light",
      description: "Lines",
    },
    broken: { image: "not-a-hash", kind: "photo" },
  },
};

test("artwork is grouped by kind in a fixed order, sorted by label", () => {
  const part = artworkPart(effective);
  assert.equal(part.total, 4);
  assert.deepEqual(
    part.kinds.map((k) => [k.kind, k.label, k.count]),
    [
      ["logo", "Logos", 2],
      ["element", "Elements", 2],
    ],
  );
  assert.deepEqual(
    part.kinds[1].pieces.map((p) => p.id),
    ["arcs", "data-lines"],
  );
});

test("a piece carries anchoring, both grounds, download and an unnamed kind is an element", () => {
  const arcs = artworkPart(effective).kinds[1].pieces[0];
  assert.deepEqual(arcs.anchor, { position: "Top right", bleed: true });
  assert.equal(arcs.grounds.light.shown, true);
  assert.equal(arcs.grounds.dark.shown, true);
  assert.equal(
    arcs.grounds.dark.url,
    `/api/v1/theme-artwork?image=${hash("c")}`,
  );
  assert.deepEqual(arcs.download, {
    url: `/api/v1/theme-artwork?image=${hash("c")}`,
    filename: "arcs.svg",
  });
  // Nothing measured: colours, usage and author are null (the page hides those rows).
  assert.equal(arcs.colours, null);
  assert.equal(arcs.usage, null);
  assert.equal(arcs.author, null);
  const lines = artworkPart(effective).kinds[1].pieces[1];
  assert.equal(lines.kind, "element");
  assert.equal(lines.label, "Data lines");
  assert.equal(lines.grounds.dark.shown, false, "light art vanishes on dark");
  assert.equal(lines.anchor.position, null);
});

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("usage, author and colours come from the server's maps; unmeasured is null, measured none is zero", () => {
  const part = artworkPart(effective, {
    usage: {
      arcs: [
        { id: uuid(2), kind: "document", title: "Zebra report" },
        { id: uuid(1), kind: "document-design", title: "Annual cover" },
        { id: uuid(2), kind: "document", title: "Zebra report" },
        { id: "not-a-uuid", kind: "document", title: "Dropped" },
        { id: uuid(3), kind: "story", title: "Dropped too" },
      ],
    },
    authors: { ["c".repeat(64)]: { id: "u1", name: "Luca" } },
    colours: {
      ["c".repeat(64)]: {
        followsTheme: false,
        swatches: ["#1A6BAA", "not-a-colour", "#d0e468", "#1a6baa"],
      },
    },
  });
  const arcs = part.kinds[1].pieces[0];
  assert.deepEqual(arcs.usage, {
    count: 2,
    assets: [
      { id: uuid(1), kind: "document-design", title: "Annual cover" },
      { id: uuid(2), kind: "document", title: "Zebra report" },
    ],
  });
  assert.deepEqual(arcs.author, { id: "u1", name: "Luca" });
  assert.deepEqual(arcs.colours, {
    followsTheme: false,
    swatches: ["#1a6baa", "#d0e468"],
  });
  const other = part.kinds[1].pieces[1];
  assert.deepEqual(other.usage, { count: 0, assets: [] }, "measured, unused");
  assert.equal(other.author, null);
  assert.equal(other.colours, null);
});

test("usage names five assets and counts them all; long titles are clipped", () => {
  const uses = Array.from({ length: 9 }, (_, i) => ({
    id: uuid(i + 1),
    kind: "document",
    title: i === 0 ? "x".repeat(500) : `Doc ${i}`,
  }));
  const arcs = artworkPart(effective, { usage: { arcs: uses } }).kinds[1]
    .pieces[0];
  assert.equal(arcs.usage.count, 9);
  assert.equal(arcs.usage.assets.length, 5);
  assert.ok(arcs.usage.assets.every((asset) => asset.title.length <= 120));
});

test("svgColours: fills and strokes, at most eight, currentColor follows the theme", () => {
  assert.deepEqual(
    svgColours(
      '<svg><path fill="#FFF"/><path stroke="rgb(26, 107, 170)"/><rect style="fill: blue"/><path fill="none"/></svg>',
    ),
    { followsTheme: false, swatches: ["#ffffff", "#1a6baa", "#0000ff"] },
  );
  assert.equal(
    svgColours('<svg><path fill="currentColor"/></svg>').followsTheme,
    true,
  );
  const many = Array.from(
    { length: 12 },
    (_, i) => `<path fill="#0000${String(i).padStart(2, "0")}"/>`,
  ).join("");
  assert.equal(svgColours(`<svg>${many}</svg>`).swatches.length, 8);
  assert.equal(svgColours(null), null);
  assert.equal(svgColours("x".repeat(MAX_COLOUR_SVG_BYTES + 1)), null);
});

test("decorationSlugs and zoneArtSlugs: the theme pieces a document or a design places", () => {
  assert.deepEqual(
    decorationSlugs(
      '# Title\n::decoration{ref="design/arcs"}\n::decoration{ref=design/data-lines}\n::decoration{ref="catalog/other"}',
    ),
    ["arcs", "data-lines"],
  );
  assert.deepEqual(decorationSlugs(42), []);
  assert.deepEqual(
    zoneArtSlugs({
      layouts: [
        {
          zones: [
            { content: { art: "arcs" } },
            { content: { art: "BAD slug" } },
          ],
        },
        { zones: [{ content: { art: "mark" } }] },
      ],
    }).sort(),
    ["arcs", "mark"],
  );
});

test("logos: primary is light, inverse is dark, the rest are others", () => {
  const part = logosPart({
    ...effective,
    artwork: {
      ...effective.artwork,
      stamp: { image: hash("e"), kind: "logo", tone: "any" },
    },
  });
  assert.equal(part.light.id, "mark");
  assert.equal(part.light.role, "primary");
  assert.equal(part.dark.id, "mark-dark");
  assert.equal(part.dark.download.filename, "mark-dark.png");
  assert.deepEqual(
    part.others.map((v) => v.id),
    ["stamp"],
  );
  assert.equal(part.clearSpace.ratio, 0.5);
  assert.deepEqual(
    part.sizes.map((s) => s.id),
    ["small", "medium", "large"],
  );
});

test("logos: a missing inverse is filled by a logo that serves any ground, else null", () => {
  const only = {
    logos: { primary: "mark" },
    artwork: { mark: effective.artwork.mark },
  };
  assert.equal(logosPart(only).dark, null);
  const withAny = {
    ...only,
    artwork: {
      ...only.artwork,
      stamp: { image: hash("e"), kind: "logo", tone: "any" },
    },
  };
  assert.equal(logosPart(withAny).dark.id, "stamp");
  assert.deepEqual(logosPart({}).others, []);
});

test("logo variant missing: a warning with an upload action unless built in", () => {
  const part = logosPart({
    logos: { primary: "mark" },
    artwork: { mark: effective.artwork.mark },
  });
  const [okLight, missingDark] = logoVariantHealthItems(part);
  assert.equal(okLight.status, "ok");
  assert.equal(okLight.action, null);
  assert.equal(missingDark.id, "logo-dark");
  assert.equal(missingDark.status, "warning");
  assert.equal(missingDark.text, "No logo for dark backgrounds.");
  assert.deepEqual(missingDark.action, { kind: "upload", page: "logos" });
  assert.equal(logoVariantHealthItems(part, { builtIn: true })[1].action, null);
  assert.ok(
    logoVariantHealthItems(logosPart({})).every((i) => i.status === "warning"),
  );
});

// Phase A review: a lone logo serving any ground filled the light slot only, so the Logos page
// and the overview showed no dark logo while Health said "A logo for dark backgrounds is set."
test("logos: a lone logo serving any ground fills both slots, and Health agrees with them", () => {
  const lone = {
    logos: { primary: "stamp" },
    artwork: { stamp: { image: hash("e"), kind: "logo", tone: "any" } },
  };
  const part = logosPart(lone);
  assert.equal(part.light?.id, "stamp");
  assert.equal(part.dark?.id, "stamp", "the dark slot is not left empty");
  assert.deepEqual(part.others, []);
  for (const item of logoVariantHealthItems(part))
    assert.equal(item.status, "ok", item.id);
  // Not named in `logos` at all, only a logo piece: the same.
  const unnamed = logosPart({ artwork: lone.artwork });
  assert.equal(unnamed.light?.id, "stamp");
  assert.equal(unnamed.dark?.id, "stamp");
  // A logo of the ground's own still wins the dark slot over the one serving any ground.
  const both = logosPart({
    ...lone,
    artwork: { ...lone.artwork, night: effective.artwork["mark-dark"] },
  });
  assert.equal(both.light.id, "stamp");
  assert.equal(both.dark.id, "night");
  // Health counts the slots: a primary made for light grounds leaves dark missing.
  const lightOnly = logosPart({
    logos: { primary: "mark" },
    artwork: { mark: effective.artwork.mark },
  });
  assert.deepEqual(
    logoVariantHealthItems(lightOnly).map((i) => [i.id, i.status]),
    [
      ["logo-light", "ok"],
      ["logo-dark", "warning"],
    ],
  );
});

test("logos: a primary made for dark grounds is the dark one", () => {
  const part = logosPart({
    logos: { primary: "night" },
    artwork: { night: effective.artwork["mark-dark"] },
  });
  assert.equal(part.light, null);
  assert.equal(part.dark?.id, "night");
  assert.equal(part.dark?.role, "primary");
});

test("labels, descriptions, author names and swatches are capped before they leave the server", () => {
  const long = "x".repeat(500);
  const part = artworkPart(
    {
      artwork: {
        big: {
          image: hash("f"),
          kind: "icon",
          label: long,
          description: long,
        },
      },
    },
    {
      // authors and colours are keyed by image hash, as artworkPart reads them.
      authors: { ["f".repeat(64)]: { id: "u1", name: long } },
      colours: {
        ["f".repeat(64)]: {
          followsTheme: false,
          swatches: Array.from(
            { length: 20 },
            (_, i) => `#0000${i.toString(16).padStart(2, "0")}`,
          ),
        },
      },
    },
  );
  const piece = part.kinds[0].pieces[0];
  assert.equal(piece.label.length, 80);
  assert.equal(piece.description.length, 280);
  assert.equal(piece.author.name.length, 80);
  assert.equal(piece.colours.swatches.length, 8);
  const logos = logosPart({
    artwork: Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [
        `logo-${String(i).padStart(2, "0")}`,
        { image: hash("a"), kind: "logo", tone: "light" },
      ]),
    ),
  });
  assert.equal(logos.others.length, 20);
});

test("measurePieces: usage only from a complete read, authors and colours from stored facts", async () => {
  const { measurePieces } =
    await import("../../server/managed/design-systems.mjs");
  const asked = [];
  const tx = {
    themeArtwork: {
      facts: async (input) => {
        asked.push(input);
        return new Map([
          [
            "c".repeat(64),
            {
              mediaType: "image/svg+xml",
              uploadedBy: { id: "u1", name: "Luca" },
              svg: new TextEncoder().encode(
                '<svg><path fill="#1a6baa"/></svg>',
              ),
            },
          ],
          // A picture whose uploader is gone and whose bytes were not read.
          [
            "d".repeat(64),
            { mediaType: "image/png", uploadedBy: null, svg: null },
          ],
        ]);
      },
    },
  };
  const placed = new Map([
    ["arcs", [{ id: uuid(1), kind: "document", title: "Report" }]],
  ]);
  const designs = [
    {
      documentId: uuid(2),
      label: "Cover design",
      manifest: { layouts: [{ zones: [{ content: { art: "arcs" } }] }] },
    },
  ];
  const measured = await measurePieces(tx, {
    tenantId: "t1",
    effective,
    placed,
    complete: true,
    designs,
  });
  assert.deepEqual(measured.usage.arcs, [
    { id: uuid(1), kind: "document", title: "Report" },
    { id: uuid(2), kind: "document-design", title: "Cover design" },
  ]);
  assert.deepEqual(measured.usage.mark, []);
  assert.equal(Object.hasOwn(measured.usage, "broken"), false);
  assert.deepEqual(measured.authors, {
    ["c".repeat(64)]: { id: "u1", name: "Luca" },
  });
  assert.deepEqual(measured.colours, {
    ["c".repeat(64)]: { followsTheme: false, swatches: ["#1a6baa"] },
  });
  assert.equal(asked.length, 1, "one read for every piece");
  assert.equal(asked[0].tenantId, "t1");
  assert.ok(asked[0].hashes.includes("c".repeat(64)));
  assert.ok(!asked[0].hashes.some((h) => h.includes("not")));
  const partial = await measurePieces(tx, {
    tenantId: "t1",
    effective,
    placed,
    complete: false,
    designs,
  });
  assert.equal(partial.usage, null, "a partial read never says unused");
  const part = artworkPart(effective, partial);
  assert.ok(part.kinds.flatMap((k) => k.pieces).every((p) => p.usage === null));
});

// Review finding: measurePieces capped the theme's pieces in their written order while
// artworkPart sorts the slugs first, so past the cap the pieces shown were not those measured.
test("measurePieces: past the cap it measures exactly the pieces artworkPart shows", async () => {
  const { measurePieces } =
    await import("../../server/managed/design-systems.mjs");
  const many = MAX_ARTWORK_PIECES + 100;
  const artwork = {};
  // Written last slug first, so the object's own order is the reverse of the sorted one.
  for (let i = many - 1; i >= 0; i -= 1)
    artwork[`piece-${String(i).padStart(4, "0")}`] = {
      image: `sha256:${i.toString(16).padStart(64, "0")}`,
      format: "png",
      kind: "element",
    };
  const big = { artwork };
  const asked = [];
  const tx = {
    themeArtwork: {
      facts: async (input) => {
        asked.push(input);
        return new Map();
      },
    },
  };
  const measured = await measurePieces(tx, {
    tenantId: "t1",
    effective: big,
    placed: new Map(),
    complete: true,
    designs: [],
  });
  const shown = artworkPart(big, measured).kinds.flatMap((k) => k.pieces);
  assert.equal(shown.length, MAX_ARTWORK_PIECES);
  assert.deepEqual(
    Object.keys(measured.usage).sort(),
    shown.map((piece) => piece.id).sort(),
  );
  assert.deepEqual(
    [...asked[0].hashes].sort(),
    shown
      .map((piece) => artwork[piece.id].image.slice("sha256:".length))
      .sort(),
  );
  assert.ok(shown.every((piece) => piece.usage !== null));
});
