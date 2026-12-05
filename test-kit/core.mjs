// The pack test kit's published names of core modules, Vite-loaded source modules and core
// files, and the functions that reach them (`core`, `coreFile`, `loadPack`). A check imports
// these through test-kit/index.mjs; the kit's capability modules import them from here.
//
// The 1.0 names are listed here; the façade names come from test-kit/surfaces/node.mjs
// (CORE_MODULES) and test-kit/surfaces/vite.mjs (SERVER_MODULES), merged after them. Every
// core module is imported lazily, so the kit loads wherever Atlas runs.
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { located } from "./data.mjs";
import { named, withSurfaces } from "./errors.mjs";
import { NODE_SURFACES } from "./surfaces/node.mjs";
import { VITE_SURFACES } from "./surfaces/vite.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

/** The core modules a check may import with `core(name)`, name to repository path or package. */
export const CORE_MODULES = withSurfaces(
  {
    "organization-pack": "server/organization-pack.mjs",
    "pack-decorations": "server/organization-pack-decorations.mjs",
    "pack-starters": "server/organization-pack-starters.mjs",
    "catalog-core": "server/catalog-core.mjs",
    "corporate-theme": "src/themes/corporate/corporate-theme.mjs",
    "document-designs": "src/themes/corporate/document-designs.mjs",
    "drawing-palette": "src/themes/drawing-palette.mjs",
    "theme-resolution": "src/spec/theme-resolution.mjs",
    "theme-css": "src/spec/theme-css.mjs",
    "colour-contrast": "src/spec/colour-contrast.mjs",
    "illustration-palette": "src/illustration/kit/file-palette.mjs",
    "illustration-authoring": "src/illustration/authoring/index.mjs",
    "illustration-samples": "src/illustration/authoring/samples.mjs",
    "story-template": "server/managed/story-template.mjs",
    "story-source": "server/managed/story-source.mjs",
    "story-envelope": "server/managed/story-envelope.mjs",
    "story-compile": "server/managed/story-compile.mjs",
    "story-preview": "server/managed/story-preview.mjs",
    "story-look": "server/managed/story-look.mjs",
    "story-import": "server/managed/story-import.mjs",
    "design-catalog": "server/managed/design-catalog.mjs",
    "content-compatibility": "server/managed/content-compatibility.mjs",
    "starter-seed": "server/managed/starter-seed.mjs",
    "mcp-prompts": "server/managed/mcp/prompts.mjs",
    // The production build's output: `atlas build` (or `pnpm build:managed`) writes it.
    "content-engine": ".managed/content-engine.mjs",
    // The presentation fixture comparison the core tests share (kit-owned since 1.1.0).
    "presentation-fixtures": "test-kit/presentation-fixtures.mjs",
    yaml: "yaml",
  },
  NODE_SURFACES,
  "core module",
);

/** The source modules `testServer().load(name)` loads through Vite, name to repository path. */
export const SERVER_MODULES = withSurfaces(
  {
    "kind-chrome": "src/chrome/kind-chrome.ts",
    "release-notes": "src/settings/release-notes.ts",
    // The starter compile entries of the core tests, kept whole in test-kit/surfaces/entries/
    // (since 1.1.0), so the builder image carries them.
    "tree-starters-entry": "test-kit/surfaces/entries/tree-starters-entry.ts",
    "marketecture-entry": "test-kit/surfaces/entries/marketecture-entry.ts",
  },
  VITE_SURFACES,
  "server module",
);

/** The core files and folders `coreFile(name)` names, name to repository path. */
export const CORE_FILES = Object.freeze({
  "base-starters": "workspace/starters",
  "design-artwork": "public/icons/design",
  // The core's two icon index files (since 1.1.0): the source index and the one the app serves
  // from public/; a pack's sets are not in them (packIcons().index is the layered index).
  "icon-index": "src/icons/index.json",
  "public-icon-index": "public/icons/index.json",
  "served-skills": "mcp/skills",
  "default-tokens.light":
    "node_modules/@elabs-ai/components-tokens/dist/themes/light.css",
  "default-tokens.dark":
    "node_modules/@elabs-ai/components-tokens/dist/themes/dark.css",
});

/** A named core module (CORE_MODULES), imported in plain Node; a bare name is a package. */
export function core(name) {
  const path = named(CORE_MODULES, "core module", name);
  return import(
    path.includes("/") ? pathToFileURL(join(root, path)).href : path
  );
}

/**
 * The absolute path of a named core file or folder (CORE_FILES); in the builder image the served
 * skills are the staged copy of the kit's data.
 */
export function coreFile(name) {
  return located(named(CORE_FILES, "core file", name), root);
}

/** The active pack (`ATLAS_PACK` or the default rule), or pack `id`, as the build loads it. */
export async function loadPack({ id, env = process.env } = {}) {
  const { loadOrganizationPack } = await core("organization-pack");
  return loadOrganizationPack({ root, env, ...(id ? { id } : {}), log: null });
}
