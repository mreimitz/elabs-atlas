// A pack check (docs/organization-pack.md, "Checks"), DG-357: the neutral pack's story design
// (workspace/templates/corporate.story-template.yaml, seeded as the default story design) is a
// whole, valid design on the default component theme. Its colours are this pack's light and dark
// theme tokens, every text pair it allows holds its own minimum, every layout draws its artwork
// from this pack's decorations on each of its surfaces, and that artwork is safe and drawn in the
// same palette.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  core,
  coreFile,
  designFiles,
  designText as layeredDesignText,
} from "@atlas/pack-test-kit";

const { buildPreview } = await core("story-preview");
const { fixedFor, footerBandTop, regionStep, TITLE_LEADING } =
  await core("story-look");
const { svgIsSafe } = await core("story-import");
const { parseTemplate } = await core("story-template");
const { designSlugOf, designSrc, parseDesignCatalog } =
  await core("design-catalog");

// The release Design family as the active pack layers it: the catalog text and every served
// file, name (`<slug>.<ext>`) to its absolute path.
const RELEASE_DESIGN_TEXT = await layeredDesignText();
const RELEASE_DESIGN_FILES = await designFiles();
const releaseDesignText = () => RELEASE_DESIGN_TEXT;
const releaseDesignFiles = () => RELEASE_DESIGN_FILES;
/** The absolute path of the file served at `/icons/design/<name>`. */
const releaseDesignFile = (name) =>
  RELEASE_DESIGN_FILES.get(name) ?? join(coreFile("design-artwork"), name);

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const designText = readFileSync(
  here("../workspace/templates/corporate.story-template.yaml"),
  "utf8",
);
const { manifest, diagnostics } = parseTemplate(designText);

/** oklch(L C h) to `#RRGGBB` (Björn Ottosson's OKLab matrices, sRGB gamut clipped). */
function oklchHex(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const encode = (x) => {
    const v = Math.min(1, Math.max(0, x));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  };
  return `#${linear
    .map((x) =>
      Math.round(encode(x) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase()}`;
}

/** The `--name: oklch(…)` custom properties of one of this pack's theme files, as hex. */
function themeColours(scheme) {
  const css = readFileSync(here(`../theme/${scheme}.css`), "utf8");
  const colours = new Map();
  for (const [, name, L, C, h] of css.matchAll(
    /^\s*--([a-z0-9-]+):\s*oklch\(([\d.]+) ([\d.]+) ([\d.]+)\);/gm,
  ))
    if (!colours.has(name)) colours.set(name, oklchHex(+L, +C, +h));
  return colours;
}
const light = themeColours("light");
const dark = themeColours("dark");

/** WCAG 2 contrast ratio of two `#RRGGBB` colours. */
function ratio(one, two) {
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [high, low] = [luminance(one), luminance(two)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

test("the neutral story design parses whole, named corporate, with no logo", () => {
  assert.deepEqual(diagnostics, []);
  assert.ok(manifest);
  assert.equal(manifest.template, "corporate");
  // It names the seeded theme, so pickers and previews resolve its roles, not the base theme's.
  assert.equal(manifest.theme, "corporate");
  assert.equal(manifest.fonts.family, "Inter");
  // Every layout the story compiler knows, each on light and dark where it offers both.
  assert.deepEqual(Object.keys(manifest.layouts).sort(), [
    "agenda",
    "appendix",
    "cover",
    "end",
    "freeform",
    "image",
    "quote",
    "section",
    "section-mirrored",
    "title-2-content",
    "title-content",
    "title-content-image",
    "title-content-light",
  ]);
  for (const [name, layout] of Object.entries(manifest.layouts))
    if (!["agenda", "title-content-light"].includes(name))
      assert.ok(
        layout.surfaces.includes("dark") && layout.surfaces.includes("light"),
        `${name} offers the dark and the light surface`,
      );
  // The neutral pack names no logo, so no fixed zone draws one.
  for (const name of Object.keys(manifest.layouts))
    for (const [zone, def] of Object.entries(fixedFor(manifest, name)))
      assert.equal(def.logo, undefined, `${name}: ${zone} draws no logo`);
});

test("its colours are the default light and dark component theme's", () => {
  assert.deepEqual(manifest.tokens, {
    surface: light.get("background"),
    "surface-alt": light.get("surface-muted"),
    "surface-dark": dark.get("background"),
    "surface-dark-deep": dark.get("sidebar"),
    ink: light.get("foreground-2"),
    "ink-strong": light.get("foreground"),
    "ink-inverse": dark.get("foreground"),
    accent: light.get("primary-text"),
    "accent-2": light.get("info-text"),
    highlight: light.get("primary"),
    contrast: light.get("chart-2"),
    muted: light.get("muted-foreground"),
    link: light.get("info-text"),
    "link-visited": light.get("foreground-2"),
  });
});

test("every text pair the design allows or a surface draws holds its minimum", () => {
  const { tokens, contrast, surfaces, vocabulary } = manifest;
  const forbidden = new Set(
    contrast.forbidden.flatMap(({ ink, on }) =>
      ink.flatMap((i) => on.map((o) => `${i}/${o}`)),
    ),
  );
  const pairs = [
    ...contrast.allowed.flatMap(({ ink, on }) =>
      ink.flatMap((i) => on.map((o) => [i, o])),
    ),
    ...Object.values(surfaces).flatMap((surface) =>
      ["ink", "title", "subtitle", "keyPhrase"]
        .filter((role) => surface[role])
        .map((role) => [surface[role], surface.background]),
    ),
    ...Object.entries(vocabulary.fills).map(([fill, ink]) => [ink, fill]),
  ];
  assert.ok(pairs.length > 20);
  for (const [ink, on] of pairs) {
    assert.ok(
      !forbidden.has(`${ink}/${on}`),
      `${ink} on ${on} is not forbidden`,
    );
    assert.ok(
      ratio(tokens[ink], tokens[on]) >= contrast.minimum,
      `${ink} on ${on}: ${ratio(tokens[ink], tokens[on]).toFixed(2)}`,
    );
  }
  // And every pair it forbids is one that would not hold.
  for (const pair of forbidden) {
    const [ink, on] = pair.split("/");
    assert.ok(
      ratio(tokens[ink], tokens[on]) < contrast.minimum,
      `${pair} is forbidden because it fails`,
    );
  }
});

test("every layout draws its artwork from this pack's pieces on each of its surfaces", () => {
  const { entries, problems } = parseDesignCatalog(releaseDesignText());
  assert.deepEqual(problems, []);
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry]));
  const refs = [...new Set(Object.values(manifest.artwork).map((p) => p.ref))];
  assert.equal(refs.length, 7);
  for (const ref of refs) {
    const slug = designSlugOf(ref);
    assert.match(slug, /^deck-/, `${ref} is one of this pack's deck pieces`);
    const entry = bySlug.get(slug);
    assert.ok(entry, `${ref} is a layered catalog entry`);
    assert.equal(entry.curated, true);
    const src = designSrc(slug, entry.format);
    assert.equal(
      releaseDesignFile(src.slice("/icons/design/".length)),
      here(`../decorations/artwork/${slug}.svg`),
    );
  }
  const resolve = (ref) => {
    const slug = designSlugOf(ref);
    return slug ? designSrc(slug, bySlug.get(slug)?.format) : null;
  };
  const preview = buildPreview(manifest, {
    resolve,
    confidentiality: "Confidential",
    footnote: "Sample footnote",
  });
  const layoutSlides = preview.slides.filter((s) => s.kind === "layout");
  // One preview slide per layout and surface.
  assert.equal(
    layoutSlides.length,
    Object.values(manifest.layouts).reduce((n, l) => n + l.surfaces.length, 0),
  );
  const variantsDrawn = new Set();
  for (const slide of layoutSlides) {
    const layout = manifest.layouts[slide.layout];
    const where = `${slide.layout} on ${slide.surface}`;
    if (layout.artwork?.length) {
      const drawn = slide.html.match(
        /<div data-layer="artwork"><img data-artwork="([^"]+)"[^>]* src="([^"]+)"/,
      );
      assert.ok(
        drawn && layout.artwork.includes(drawn[1]),
        `${where}: layout artwork`,
      );
      assert.equal(drawn[2], resolve(manifest.artwork[drawn[1]].ref), where);
      variantsDrawn.add(drawn[1]);
    }
    for (const [zone, def] of Object.entries(
      fixedFor(manifest, slide.layout),
    )) {
      if (!def.artwork) continue;
      const zoneHtml = slide.html.slice(
        slide.html.indexOf(`data-zone="${zone}"`),
      );
      assert.match(
        zoneHtml,
        new RegExp(
          `^data-zone="${zone}"><img data-artwork="${def.artwork}"[^>]* src="/icons/design/deck-`,
        ),
        `${where}: ${zone}`,
      );
    }
    for (const [, src] of slide.html.matchAll(
      /<img data-artwork="[^"]+"[^>]* src="([^"]+)"/g,
    ))
      assert.match(src, /^\/icons\/design\/deck-[a-z0-9-]+\.svg$/, where);
  }
  // Every layout variant the design offers is drawn on one of its surfaces.
  assert.deepEqual(
    [...variantsDrawn].sort(),
    [
      ...new Set(
        Object.values(manifest.layouts).flatMap((l) => l.artwork ?? []),
      ),
    ].sort(),
  );
});

test("its artwork is safe and drawn in the component theme's colours", async () => {
  const palette = new Set([...light.values(), ...dark.values()]);
  const names = [...releaseDesignFiles().keys()].filter((n) =>
    n.startsWith("deck-"),
  );
  assert.equal(names.length, 7);
  for (const name of names) {
    const svg = await readFile(releaseDesignFile(name), "utf8");
    assert.equal(svgIsSafe(svg), true, name);
    // The base family's file rules (scripts/tests/design-catalog.test.mjs): small vector art
    // with a viewBox and a chosen preserveAspectRatio, nothing raster, scripted or external.
    assert.ok(
      statSync(releaseDesignFile(name)).size < 4096,
      `${name} is small`,
    );
    assert.match(svg, /^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.match(svg, /viewBox="0 0 \d+ \d+"/, name);
    assert.match(
      svg,
      /preserveAspectRatio="x(?:Min|Mid|Max)Y(?:Min|Mid|Max) (?:slice|meet)"/,
      name,
    );
    assert.doesNotMatch(
      svg,
      /<image|<script|<foreignObject|href=|url\((?!#)|\son[a-z]+=/i,
      name,
    );
    assert.match(svg, /role="img" aria-label="[^"]+"/, name);
    const colours = [...svg.matchAll(/#[0-9A-Fa-f]{6}\b/g)].map(([hex]) =>
      hex.toUpperCase(),
    );
    assert.ok(colours.length > 0, name);
    for (const hex of colours)
      assert.ok(palette.has(hex), `${name}: ${hex} is a theme colour`);
  }
});

/**
 * An average advance of a bold sans letter, in em: a title of `max` letters at its type step needs
 * this many letters' width, wrapped at the region's width.
 */
const ADVANCE = 0.55;

test("the cover title holds a title of its full length, and the subtitle, presenter and date follow below it", () => {
  const layout = manifest.layouts.cover;
  const { title } = layout.regions;
  const size =
    manifest.scale[regionStep("title", title, layout, manifest.scale)];
  const lines = Math.ceil((title.max * ADVANCE * size) / title.at.w);
  assert.ok(title.lines >= lines, `the line budget holds ${lines} lines`);
  assert.ok(
    title.at.h >= title.lines * TITLE_LEADING * size,
    `${title.lines} lines of ${size} px fit ${title.at.h} px`,
  );
  let bottom = title.at.y + title.at.h;
  for (const name of ["subtitle", "presenter", "date"]) {
    const { at } = layout.regions[name];
    assert.ok(at.y >= bottom, `${name} starts below the region above it`);
    bottom = at.y + at.h;
  }
  assert.ok(bottom <= footerBandTop(manifest), "the date clears the footers");
  const logo = layout.regions["customer-logo"].at;
  assert.ok(
    title.at.y >= logo.y + logo.h,
    "the title starts below the customer logo",
  );
});
