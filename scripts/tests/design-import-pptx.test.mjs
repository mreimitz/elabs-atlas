/**
 * DG-609: a design system started from a PowerPoint (server/managed/design-import-pptx.mjs), on
 * decks built here from the template importer's test deck (helpers/presentation-deck.mjs) with
 * a heading font of its own and pictures on the slide master. The theme's colours are generated,
 * so the roles are proved to follow the theme SLOT. Every value filled carries one check.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCollector,
  DesignImportError,
  MAX_IMPORT_PICTURES,
} from "../../server/managed/design-import-common.mjs";
import {
  extractPresentation,
  PPTX_COLOUR_ROLES,
} from "../../server/managed/design-import-pptx.mjs";
import {
  importPresentation,
  THEME_ROLES,
} from "../../server/managed/story-import.mjs";
import {
  deckEntries,
  rels,
  slotColours,
  zip,
} from "./helpers/presentation-deck.mjs";

const EMU = 12192000 / 1920; // per canvas px
const emu = (px) => Math.round(px * EMU);
const png = (size, seed) => {
  const bytes = Buffer.alloc(size, seed);
  Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(bytes);
  return bytes;
};
const UNSAFE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>void 0</script></svg>';

let shapeId = 900;
const masterPicture = (name, embed, [x, y, w, h]) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${shapeId++}" name="${name}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${embed}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

/**
 * The test deck with "Test Display" as its heading font and three master pictures: a small
 * logo (bottom right), a full-slide ground and an unsafe SVG. `logoBytes` sizes the logo.
 */
function designDeck({ swap = false, logoBytes = 64 } = {}) {
  const entries = deckEntries({
    swap,
    extra: [
      {
        name: "ppt/media/master-logo.png",
        data: png(logoBytes, 1),
        method: 0,
      },
      { name: "ppt/media/master-ground.png", data: png(96, 2), method: 0 },
      { name: "ppt/media/master-unsafe.svg", data: UNSAFE_SVG },
    ],
  });
  return zip(
    entries.map((entry) => {
      if (entry.name === "ppt/theme/theme1.xml")
        return {
          ...entry,
          data: entry.data.replace(
            '<a:majorFont><a:latin typeface="Test Sans"/>',
            '<a:majorFont><a:latin typeface="Test Display"/>',
          ),
        };
      if (entry.name === "ppt/slideMasters/slideMaster1.xml")
        return {
          ...entry,
          data: entry.data.replace(
            "</p:spTree>",
            `${masterPicture("Master Logo", "rId7", [1700, 1000, 150, 60])}${masterPicture("Master Ground", "rId8", [0, 0, 1920, 1080])}${masterPicture("Unsafe Mark", "rId9", [20, 20, 40, 40])}</p:spTree>`,
          ),
        };
      if (entry.name === "ppt/slideMasters/_rels/slideMaster1.xml.rels")
        return {
          ...entry,
          data: rels([
            ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
            ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"],
            ["rId3", "theme", "../theme/theme1.xml"],
            ["rId7", "image", "../media/master-logo.png"],
            ["rId8", "image", "../media/master-ground.png"],
            ["rId9", "image", "../media/master-unsafe.svg"],
          ]),
        };
      return entry;
    }),
  );
}

/** Every filled value as `part:key`, the way its check names it. */
function filledKeys(data) {
  return [
    ...data.colours.map((c) => `colours:${c.role}`),
    ...data.type.map((t) => `type:${t.use}`),
    ...data.scale.map((s) => `scale:${s.label}`),
    ...["light", "dark"]
      .filter((ground) => data.logos[ground])
      .map((ground) => `logos:${ground}`),
    ...data.artwork.map((a) => `artwork:${a.slug}`),
  ].sort();
}

test("pptx: the theme's colours map to brand roles by slot, light only", () => {
  for (const swap of [false, true]) {
    const colours = slotColours(swap);
    const { data } = extractPresentation(designDeck({ swap }));
    assert.equal(data.colours.length, PPTX_COLOUR_ROLES.length);
    for (const [role, slot] of PPTX_COLOUR_ROLES) {
      const row = data.colours.find((c) => c.role === role);
      assert.ok(row, role);
      assert.equal(
        row.light,
        `#${colours[slot].toLowerCase()}`,
        `${role} <- ${slot}`,
      );
      assert.equal(
        row.dark,
        null,
        "a theme has one colour scheme: no dark value",
      );
    }
    // The swapped deck moves the accent with its slot, not with its old value.
    const accent = data.colours.find((c) => c.role === "brand.accent");
    assert.equal(accent.light, `#${colours.accent1.toLowerCase()}`);
  }
  // The template map's slots, plus accent2 as the strong accent.
  const roles = Object.fromEntries(PPTX_COLOUR_ROLES);
  for (const [role, slot] of Object.entries(THEME_ROLES))
    assert.equal(roles[`brand.${role}`], slot, role);
  assert.equal(roles["brand.accent-strong"], "accent2");
  assert.equal(roles["brand.surface-dark-deep"], undefined, "never derived");
});

test("pptx: major and minor fonts, master text sizes and slide layouts", () => {
  const { data, checks } = extractPresentation(designDeck());
  assert.deepEqual(
    data.type.map((t) => [t.use, t.family, t.embedding]),
    [
      ["Headings", "Test Display", "missing"],
      ["Text", "Test Sans", "missing"],
    ],
  );
  assert.deepEqual(
    data.scale.map((s) => [s.label, s.size, s.unit, s.family]),
    [
      ["Title", 32, "pt", "Test Display"],
      ["Body", 18, "pt", "Test Sans"],
    ],
  );
  assert.deepEqual(
    checks.filter((c) => c.part === "layouts"),
    [
      {
        part: "layouts",
        key: "title-content",
        from: 'slide master, layout 1: "Dark Title, Subtitle and Content"',
      },
      {
        part: "layouts",
        key: "quote",
        from: 'slide master, layout 2: "Quote"',
      },
    ],
    "keyed by the slide layout each one fills",
  );
  const { slides } = extractPresentation(designDeck());
  assert.deepEqual(
    slides.layouts.map((l) => [l.layout, l.name, l.index]),
    [
      ["title-content", "Dark Title, Subtitle and Content", 1],
      ["quote", "Quote", 2],
    ],
  );
  assert.deepEqual(slides.logo, { x: 61, y: 991, w: 126, h: 70 });
  assert.equal(
    checks.find((c) => c.part === "type" && c.key === "Headings").from,
    'the heading font (major font) of the theme "Generated Palette"',
  );
});

test("pptx: logos from the dark layout and the master, the rest as artwork", () => {
  const { data, pictures, problems } = extractPresentation(designDeck());
  // The layout's bottom-left logo stands on a dark layout: the dark logo.
  assert.equal(data.logos.dark.slug, "logo-dark");
  assert.equal(data.logos.dark.format, "svg");
  // The master's small picture fills the light ground, which the file has no layout logo for.
  assert.equal(data.logos.light.slug, "logo-light");
  assert.equal(data.logos.light.label, "Master Logo");
  assert.equal(data.logos.light.format, "png");
  const use = Object.fromEntries(pictures.map((p) => [p.slug, p.use]));
  assert.equal(use["logo-light"], "logo-light");
  assert.equal(use["logo-dark"], "logo-dark");
  // The contrail and the master's full-slide ground are artwork.
  const contrail = data.artwork.find((a) => a.slug === "contrail-top");
  assert.ok(contrail, "the contrail is artwork");
  assert.equal(contrail.format, "png");
  const ground = data.artwork.find((a) => a.label === "Master Ground");
  assert.ok(ground);
  assert.equal(ground.kind, "background");
  for (const a of data.artwork) assert.equal(use[a.slug], "artwork", a.slug);
  // Every picture is named by a logo or artwork row; bytes are the file's own.
  const named = new Set([
    data.logos.light.slug,
    data.logos.dark.slug,
    ...data.artwork.map((a) => a.slug),
  ]);
  assert.deepEqual(new Set(pictures.map((p) => p.slug)), named);
  for (const p of pictures) assert.ok(p.bytes.length > 0, p.slug);
  // The unsafe SVG is not taken, and a problem says so.
  assert.ok(!pictures.some((p) => p.name === "Unsafe Mark"));
  assert.ok(
    problems.some(
      (p) => p.line === null && /Unsafe Mark.*scripts/.test(p.message),
    ),
  );
});

test("pptx: every value filled carries exactly one check", () => {
  const { data, checks } = extractPresentation(designDeck());
  const valueChecks = checks
    .filter((c) => c.part !== "layouts")
    .map((c) => `${c.part}:${c.key}`)
    .sort();
  assert.deepEqual(valueChecks, filledKeys(data));
  assert.equal(new Set(valueChecks).size, valueChecks.length, "no value twice");
  for (const c of checks) {
    assert.ok(
      [
        "colours",
        "type",
        "scale",
        "logos",
        "artwork",
        "layouts",
        "brand",
      ].includes(c.part),
    );
    assert.equal(typeof c.from, "string");
    assert.ok(c.from.length > 0);
  }
  assert.equal(
    checks.find((c) => c.part === "colours" && c.key === "brand.accent").from,
    'theme colour accent1 of the theme "Generated Palette"',
  );
  assert.equal(data.name, null, "brand fields are not filled");
  assert.deepEqual(data.rules, []);
});

test("pptx: a logo past the logo size bound is left out with a problem", () => {
  const { data, problems, checks } = extractPresentation(
    designDeck({ logoBytes: 600 * 1024 }),
  );
  assert.equal(data.logos.light, null);
  assert.ok(!checks.some((c) => c.part === "logos" && c.key === "light"));
  assert.ok(problems.some((p) => /Master Logo.*512 KB/.test(p.message)));
});

test("pptx: the picture count bound", () => {
  const collector = createCollector();
  const slugs = [];
  for (let i = 0; i <= MAX_IMPORT_PICTURES; i += 1)
    slugs.push(
      collector.picture({
        slug: "piece",
        name: `Piece ${i}`,
        mediaType: "image/png",
        bytes: png(16, i),
        use: "artwork",
        kind: "element",
      }),
    );
  assert.equal(slugs.filter(Boolean).length, MAX_IMPORT_PICTURES);
  assert.equal(slugs[MAX_IMPORT_PICTURES], null);
  assert.equal(
    new Set(slugs.filter(Boolean)).size,
    MAX_IMPORT_PICTURES,
    "slugs are unique",
  );
  const { problems, pictures } = collector.finish();
  assert.equal(pictures.length, MAX_IMPORT_PICTURES);
  assert.ok(
    problems.some((p) => /1 more picture was left out/.test(p.message)),
  );
});

test("pptx: refusals keep the template import's codes (413 bound, 422 otherwise)", () => {
  const refused = (fn, status, code, reason) =>
    assert.throws(
      fn,
      (error) =>
        error instanceof DesignImportError &&
        error.status === status &&
        error.code === code &&
        error.reason === reason,
      reason,
    );
  refused(
    () => extractPresentation(Buffer.from("not a package at all")),
    422,
    "validation-failed",
    "not-a-package",
  );
  refused(
    () => extractPresentation(Buffer.alloc(0)),
    422,
    "validation-failed",
    "not-a-package",
  );
  refused(
    () =>
      extractPresentation(designDeck(), { limits: { maxArchiveBytes: 64 } }),
    413,
    "request-too-large",
    "package-too-large",
  );
  // A package that is no presentation.
  refused(
    () => extractPresentation(zip([{ name: "a.xml", data: "<a/>" }])),
    422,
    "validation-failed",
    "missing-part",
  );
});

test("pptx: the template importer's additions read nothing without withMedia", () => {
  const result = importPresentation(designDeck());
  assert.equal(result.theme.heading, "Test Display");
  assert.deepEqual(result.master.sizes, { title: 32, body: 18 });
  assert.deepEqual(
    result.master.pictures.map((p) => [
      p.name,
      p.mediaType,
      "data" in p,
      "safe" in p,
    ]),
    [
      ["Master Logo", "image/png", false, false],
      ["Master Ground", "image/png", false, false],
      ["Unsafe Mark", "image/svg+xml", false, false],
    ],
  );
});

test("pptx: the extraction is deterministic", () => {
  const strip = (r) => ({
    ...r,
    pictures: r.pictures.map((p) => ({ ...p, bytes: p.bytes.toString("hex") })),
  });
  assert.deepEqual(
    strip(extractPresentation(designDeck())),
    strip(extractPresentation(designDeck())),
  );
});
