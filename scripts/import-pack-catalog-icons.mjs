#!/usr/bin/env node
/** Import the active organization pack's complete owner-supplied icon collection without
 * changing SVG geometry. Every organization constant comes from the pack's curation settings and
 * manifest (scripts/pack-curation.mjs); a pack without them has nothing to import.
 * Usage: node scripts/import-pack-catalog-icons.mjs /path/to/source/assets
 * Then: pnpm icons:index
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { curatePackCatalog, packIconFile } from "./curate-pack-catalog.mjs";
import { format } from "prettier";
import { renderPackArtwork } from "./pack-icon-artwork.mjs";
import { packCuration, runCurationCli } from "./pack-curation.mjs";

await runCurationCli(main);

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const {
    settings,
    collection,
    file,
    provenance: provenancePath,
  } = packCuration(root);
  const { idPrefix, iconSet, retiredFolder } = collection;
  const iconFolder = settings.source.icons;
  const sourceRoot = process.argv[2];
  if (!sourceRoot) throw new Error(`Pass ${settings.source.hint}.`);
  const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
  const config = readJson(file(settings.icons));
  const inventory = readJson(file(settings.inventory));
  const metadata = readJson(resolve(sourceRoot, settings.source.metadata));
  const sha256 = (text) => createHash("sha256").update(text).digest("hex");
  const sources = Object.keys(inventory.files).sort();
  const discovered = readdirSync(resolve(sourceRoot, iconFolder), {
    recursive: true,
  })
    .filter((path) => path.endsWith(".svg"))
    .map((path) => `${iconFolder}/${path}`)
    .sort();
  if (JSON.stringify(discovered) !== JSON.stringify(sources))
    throw new Error(
      "Source SVG inventory changed. Review and update the complete source inventory first.",
    );
  const pending = new Map();
  const provenance = {
    source: config.source,
    importedOn: config.importedOn,
    colors: config.colors,
    transformation: settings.transformation,
    assets: {},
    mappings: {},
    collection: {},
    logos: {},
  };
  const stems = new Map();
  for (const source of sources) {
    const stem = basename(source, ".svg");
    stems.set(stem, (stems.get(stem) ?? 0) + 1);
  }
  const establishedSources = new Set(Object.values(config.mappings));
  const assetNames = new Map();
  const usedNames = new Set();
  for (const source of sources) {
    const category = source.split("/")[1];
    const originalStem = basename(source, ".svg");
    const stem =
      stems.get(originalStem) > 1 && !establishedSources.has(source)
        ? `${category}-${originalStem}`
        : originalStem;
    if (
      !config.categories[category] ||
      usedNames.has(stem) ||
      `${idPrefix}${stem}`.length > 64
    )
      throw new Error(`Invalid or duplicate collection key: ${source}`);
    usedNames.add(stem);
    assetNames.set(source, stem);
    const icon = `${iconSet}/${stem}`;
    provenance.collection[source] = {
      icon,
      entry: `${idPrefix}${stem}`,
      folder: `${retiredFolder}/${category}`,
    };
    const svg = readFileSync(resolve(sourceRoot, source), "utf8");
    if (sha256(svg) !== inventory.files[source])
      throw new Error(`Source changed: ${source}`);
    if (
      /<script|<foreignObject|\son[a-z]+\s*=|(?:href|xlink:href)\s*=\s*["'](?!#[\w-]+["'])|@import|url\((?!#[\w-]+\))/i.test(
        svg,
      )
    )
      throw new Error(`Unsafe SVG: ${source}`);
    const variables = settings.artwork.colorVariables;
    const sourceColors = variables.filter((color) => svg.includes(color));
    const variants = {};
    for (const [theme, neutral] of [
      ["light", config.colors.lightNeutral],
      ["dark", config.colors.darkNeutral],
    ]) {
      const transformed = renderPackArtwork(
        svg,
        { neutral, accent: config.colors.accent },
        settings.artwork,
      );
      if (/var\(|currentColor/.test(transformed))
        throw new Error(`Unresolved source colors: ${source}`);
      const output = `public/icons/${iconSet}/${theme === "dark" ? "dark/" : ""}${stem}.svg`;
      pending.set(output, transformed);
      variants[theme] = { path: output, sha256: sha256(transformed) };
    }
    provenance.assets[icon] = {
      source,
      originalFilename:
        metadata[source.slice(`${iconFolder}/`.length)]?.source_file ??
        basename(source),
      sourceSha256: sha256(svg),
      sourceColors,
      sourcePath: `public/icons/${iconSet}/source/${source.slice(`${iconFolder}/`.length)}`,
      transparentKnockout: svg.includes(variables[2]),
      variants,
    };
  }
  for (const asset of Object.values(provenance.assets)) {
    pending.set(
      asset.sourcePath,
      readFileSync(resolve(sourceRoot, asset.source), "utf8"),
    );
  }
  for (const [entry, source] of Object.entries(config.mappings)) {
    const stem = assetNames.get(source);
    if (!stem) throw new Error(`Missing mapped source: ${source}`);
    provenance.mappings[entry] = `${iconSet}/${stem}`;
  }
  for (const [output, source] of Object.entries(config.logos)) {
    const svg = readFileSync(resolve(sourceRoot, source), "utf8");
    pending.set(output, svg);
    provenance.logos[output] = {
      source,
      sourceSha256: sha256(svg),
      sha256: sha256(svg),
    };
  }
  for (const [path, text] of curatePackCatalog(root, provenance))
    pending.set(path, text);
  pending.set(
    provenancePath,
    await format(JSON.stringify(provenance), { parser: "json" }),
  );
  // Validate every source and all catalog changes before changing the checkout.
  for (const [path, contents] of pending) {
    mkdirSync(dirname(packIconFile(root, path)), { recursive: true });
    writeFileSync(packIconFile(root, path), contents);
  }
  console.log(
    `Imported all ${sources.length} ${settings.name} glyphs in both themes, retained existing semantic entries, and applied the reviewed subject hierarchy.`,
  );
}
