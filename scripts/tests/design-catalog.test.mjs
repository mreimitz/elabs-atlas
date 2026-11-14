/**
 * DG-168: the catalog's Design family. `catalog/design.yaml` against its schema and the files
 * (every entry has its file, every file has an entry, every enum value is valid, the server's slug
 * and file lists match), the hand-drawn pieces are small vector art, the
 * reader's problems, the catalog services'
 * `design/<slug>` entry, the reserved vendor name, and that neither the hosted release catalog
 * nor the retiring local catalog reads the family as a vendor.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { runnerImport } from "vite";
import { atlasPack } from "../../server/organization-pack-plugin.mjs";
import {
  DESIGN_ANCHORS,
  DESIGN_FAMILIES,
  DESIGN_FILES,
  DESIGN_FORMATS,
  DESIGN_SLUGS,
  DESIGN_TONES,
  designBrief,
  designCatalogOf,
  designEntryDetail,
  parseDesignCatalog,
  searchDesign,
} from "../../server/managed/design-catalog.mjs";
import { designEntryOrMissing } from "../../server/managed/catalog-services.mjs";
import { DOCUMENT_GUIDE } from "../../server/managed/mcp/document-guide.mjs";
import { parseDocumentBody } from "../../server/managed/document-references.mjs";
import {
  assertVendorName,
  CatalogError,
  DESIGN_VENDOR,
} from "../../server/catalog-core.mjs";
import {
  releaseDesignFile,
  releaseDesignFiles,
  releaseDesignText,
} from "./helpers/release-design.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const text = releaseDesignText();
const raw = parse(text);
const files = [...releaseDesignFiles().keys()].sort();
const load = async (file) =>
  (
    await runnerImport(join(root, file), {
      root,
      configFile: false,
      logLevel: "error",
      // DG-347: the content engine reads the organization pack's modules.
      plugins: [atlasPack()],
    })
  ).module;

const DRAWN = "Atlas, drawn for RS-14 (2026-10-18)";
// DG-222-C: the slide master's artwork (a pack's pieces, pack/<id>/checks/design-catalog.test.mjs).
const isSlide = (slug) => slug.startsWith("slide-");
// DG-357: a pack's own pieces are the ones the base catalog/design.yaml does not hold, whatever
// their slug; the slide master's are one pack's. Their files and look are that pack's checks
// (pack/<id>/checks/); here they keep every field and value rule.
const BASE = parse(readFileSync(join(root, "catalog/design.yaml"), "utf8"));
const isPack = (slug) => !Object.hasOwn(BASE, slug);
const EXTENSION = { svg: "svg", png: "png", jpeg: "jpg" };
const fileOf = (slug) => `${slug}.${EXTENSION[raw[slug].format ?? "svg"]}`;
const drawnFiles = files.filter(
  (file) => !isPack(file.slice(0, file.lastIndexOf("."))),
);

const REQUIRED = [
  "name",
  "description",
  "family",
  "anchor",
  "bleed",
  "size",
  "tone",
  "source",
  "curated",
];

test("DG-168: design.yaml holds 6 to 10 hand-drawn pieces, and every piece has every required field and valid values", () => {
  const slugs = Object.keys(raw);
  const drawn = slugs.filter((slug) => !isPack(slug));
  assert.ok(drawn.length >= 6 && drawn.length <= 10, `${drawn.length}`);
  for (const required of ["streak-light", "data-lines", "swoosh"])
    assert.ok(slugs.includes(required), required);
  for (const [slug, entry] of Object.entries(raw)) {
    assert.match(slug, /^[a-z0-9][a-z0-9-]{0,63}$/, slug);
    for (const field of REQUIRED)
      assert.ok(field in entry, `${slug} lacks ${field}`);
    assert.ok(DESIGN_FAMILIES.includes(entry.family), `${slug} family`);
    assert.ok(DESIGN_ANCHORS.includes(entry.anchor), `${slug} anchor`);
    assert.ok(DESIGN_TONES.includes(entry.tone), `${slug} tone`);
    assert.equal(typeof entry.bleed, "boolean", `${slug} bleed`);
    assert.ok(entry.size >= 0.05 && entry.size <= 1, `${slug} size`);
    // DG-340: the one slide piece no importer extracted; it says what it was derived from.
    if (slug === "slide-logo-white")
      assert.equal(
        entry.source,
        "Derived from the slide master's inverse logo: the same shapes, with the green part white",
      );
    else if (isSlide(slug))
      assert.match(
        entry.source,
        / by the presentation importer \(DG-222\)$/,
        slug,
      );
    // DG-357: another pack piece names where it comes from, never the base family's drawing.
    else if (isPack(slug)) {
      assert.equal(typeof entry.source, "string", slug);
      assert.ok(entry.source.length > 0 && entry.source !== DRAWN, slug);
    } else assert.equal(entry.source, DRAWN, slug);
    assert.ok(
      entry.format === undefined || DESIGN_FORMATS.includes(entry.format),
      `${slug} format`,
    );
    // Only the slide master's pieces are raster; the hand-drawn family stays vector.
    if (!isSlide(slug)) assert.equal(entry.format, undefined, `${slug} format`);
    assert.equal(entry.curated, true, slug);
  }
  const { entries, problems } = parseDesignCatalog(text);
  assert.deepEqual(problems, []);
  assert.equal(entries.length, slugs.length);
  // Every family but the logo has a hand-drawn piece; a logo is a pack's slide piece, and that
  // every family is present with the pack's pieces is a pack check
  // (pack/<id>/checks/design-catalog.test.mjs).
  assert.deepEqual(
    [
      ...new Set(entries.filter((e) => !isPack(e.slug)).map((e) => e.family)),
    ].sort(),
    DESIGN_FAMILIES.filter((family) => family !== "logo").sort(),
  );
});

test("DG-168: every entry has its file, every file has an entry, and the server's slug and file lists match", () => {
  const slugs = Object.keys(raw);
  assert.deepEqual(
    files,
    slugs.map(fileOf).sort(),
    "public/icons/design holds exactly the entries' files",
  );
  assert.deepEqual(
    [...DESIGN_SLUGS],
    slugs,
    "design-catalog.mjs DESIGN_SLUGS is design.yaml's keys in order",
  );
  assert.deepEqual(
    Object.entries(DESIGN_FILES).map(([slug, ext]) => `${slug}.${ext}`),
    slugs.map(fileOf),
    "design-files.mjs DESIGN_FILES names each entry's file",
  );
  for (const entry of parseDesignCatalog(text).entries) {
    assert.equal(entry.src, `/icons/design/${fileOf(entry.slug)}`);
    assert.equal(entry.format, raw[entry.slug].format ?? "svg");
  }
});

test("DG-168: every hand-drawn piece is a small vector file with a viewBox and a chosen preserveAspectRatio", () => {
  assert.ok(drawnFiles.length >= 6);
  for (const file of drawnFiles) {
    const svg = readFileSync(releaseDesignFile(file), "utf8");
    assert.ok(
      statSync(releaseDesignFile(file)).size < 4096,
      `${file} is small`,
    );
    assert.match(svg, /^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.match(svg, /viewBox="0 0 \d+ \d+"/, file);
    assert.match(
      svg,
      /preserveAspectRatio="x(?:Min|Mid|Max)Y(?:Min|Mid|Max) (?:slice|meet)"/,
      file,
    );
    // No raster, script, external reference or event handler.
    assert.doesNotMatch(
      svg,
      /<image|<script|<foreignObject|href=|url\((?!#)|\son[a-z]+=/i,
      file,
    );
    // The green family: every colour is a green.
    for (const [, hex] of svg.matchAll(/#([0-9a-f]{6})\b/gi)) {
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
      assert.ok(g > r && g > b, `${file}: #${hex} is not a green`);
    }
  }
});

test("DG-168: the reader names each wrong entry and leaves it out", () => {
  const { entries, problems } = parseDesignCatalog(
    [
      "ok:",
      "  name: Ok",
      "  description: Fine.",
      "  family: swoosh",
      "  anchor: top",
      "  bleed: false",
      "  size: 0.5",
      "  tone: dark",
      "  source: test",
      "  curated: false",
      "wrong-family:",
      "  name: X",
      "  description: X",
      "  family: blob",
      "  anchor: top",
      "  bleed: true",
      "  size: 0.5",
      "  tone: light",
      "  source: test",
      "  curated: true",
      "big:",
      "  name: X",
      "  description: X",
      "  family: streak",
      "  anchor: top",
      "  bleed: true",
      "  size: 2",
      "  tone: light",
      "  source: test",
      "  curated: true",
      "extra:",
      "  name: X",
      "  colour: red",
      "Bad_Slug: {}",
      "gif:",
      "  name: X",
      "  description: X",
      "  family: logo",
      "  anchor: top",
      "  bleed: false",
      "  size: 0.5",
      "  tone: light",
      "  format: gif",
      "  source: test",
      "  curated: true",
      "swoosh:",
      "  name: X",
      "  description: X",
      "  family: swoosh",
      "  anchor: top",
      "  bleed: false",
      "  size: 0.5",
      "  tone: light",
      "  format: png",
      "  source: test",
      "  curated: true",
      "",
    ].join("\n"),
  );
  assert.deepEqual(
    entries.map((e) => e.name),
    ["design/ok"],
  );
  assert.deepEqual(problems, [
    "design/wrong-family: family is one of streak, data-lines, swoosh, background, logo.",
    "design/big: size is a share of the page width from 0.05 to 1.",
    "design/extra: has an unknown field colour.",
    "design/Bad_Slug: the key must be a lowercase slug.",
    "design/gif: format is one of svg, png, jpeg.",
    "design/swoosh: format must match the release file (.svg).",
  ]);
  assert.deepEqual(parseDesignCatalog("- a\n- b\n").problems, [
    "catalog/design.yaml must be a mapping of pieces by slug.",
  ]);
  assert.deepEqual(parseDesignCatalog("a: [").problems, [
    "catalog/design.yaml is not readable YAML.",
  ]);
  assert.deepEqual(parseDesignCatalog(undefined), {
    entries: [],
    problems: [],
  });
});

test("DG-168: the content engine's family, search, brief and entry detail", () => {
  assert.deepEqual(designCatalogOf({}), { entries: [], problems: [] });
  const { entries } = designCatalogOf({ DESIGN_CATALOG_TEXT: text });
  assert.equal(entries.length, DESIGN_SLUGS.length);
  // The family's slug and the pieces' names ("Data lines") both find them.
  for (const query of ["data-lines", "data lines"])
    assert.deepEqual(
      searchDesign(entries, query).map((e) => e.slug),
      ["data-lines", "data-lines-left", "data-lines-on-dark"],
      query,
    );
  assert.deepEqual(searchDesign(entries, "lambda"), []);
  // The base family's dark pieces, in catalog order, case-insensitive; with a pack's pieces the
  // list goes on with theirs (pack/<id>/checks/design-catalog.test.mjs).
  const base = designCatalogOf({
    DESIGN_CATALOG_TEXT: readFileSync(
      join(root, "catalog/design.yaml"),
      "utf8",
    ),
  }).entries;
  assert.deepEqual(
    searchDesign(base, "DARK").map((e) => e.slug),
    ["streak-on-dark", "data-lines-on-dark"],
  );
  assert.deepEqual(
    searchDesign(entries, "DARK")
      .map((e) => e.slug)
      .slice(0, 2),
    ["streak-on-dark", "data-lines-on-dark"],
  );
  assert.equal(searchDesign(entries, "decoration", { limit: 2 }).length, 2);
  const brief = designBrief(entries[0]);
  assert.deepEqual(Object.keys(brief), [
    "name",
    "label",
    "description",
    "family",
    "anchor",
    "size",
    "bleed",
    "tone",
    "tags",
    "src",
    "place",
  ]);
  // The directive each piece offers is valid document text.
  for (const e of entries)
    assert.deepEqual(
      parseDocumentBody(`${designBrief(e).place}\n`).diagnostics,
      [],
    );
  assert.equal(designEntryDetail(entries, "design/swoosh").family, "swoosh");
  assert.equal(designEntryDetail(entries, "design/none"), null);
  assert.equal(designEntryDetail(entries, "swoosh"), null);
  assert.equal(designEntryOrMissing(entries, "design/swoosh").slug, "swoosh");
  assert.throws(
    () => designEntryOrMissing(entries, "design/none"),
    (error) => error instanceof CatalogError && error.status === 404,
  );
});

test("DG-168: design is a reserved vendor name, and the document guide teaches ::decoration", () => {
  assert.equal(DESIGN_VENDOR, "design");
  assert.throws(() => assertVendorName("design"), CatalogError);
  assert.doesNotThrow(() => assertVendorName("designs"));
  const line = DOCUMENT_GUIDE.directives.decoration;
  assert.match(line, /::decoration\{ref="design\/<piece>"/);
  for (const anchor of DESIGN_ANCHORS) assert.ok(line.includes(anchor), anchor);
});

test("DG-168: the bundled release catalog carries the family, never as a vendor", async () => {
  const { RELEASE_CATALOG } = await load("src/catalog/release-catalog.ts");
  assert.ok(!("design" in RELEASE_CATALOG.vendors), "design is not a vendor");
  assert.ok(Object.keys(RELEASE_CATALOG.vendors).length > 0);
  const design = await load("src/catalog/design-catalog.ts");
  assert.equal(design.DESIGN_CATALOG_TEXT, text);
  assert.deepEqual(design.DESIGN_PROBLEMS, []);
  assert.deepEqual(
    design.DESIGN_PIECES.map((p) => p.slug),
    [...DESIGN_SLUGS],
  );
  assert.equal(design.designPiece("design/swoosh")?.anchor, "behind-next");
  assert.equal(design.designPiece("catalog/aws/s3"), undefined);
  assert.equal(
    design.decorationMarkerOf({ ref: "design/streak-light", size: "0.3" }).size,
    "0.3",
  );
  const engine = await load("server/managed/content-engine-entry.ts");
  assert.equal(engine.DESIGN_CATALOG_TEXT, text);
});
