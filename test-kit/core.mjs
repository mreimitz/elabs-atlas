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
    // Since 1.2.0: the MCP guide modules and the tables-and-keys import, each reading the active
    // pack once per process (run them in a child with the pack set, as runCheckModule does).
    "mcp-product-guide": "server/managed/mcp/product-guide.mjs",
    "mcp-kind-guide": "server/managed/mcp/kind-guide.mjs",
    "mcp-document-guide": "server/managed/mcp/document-guide.mjs",
    "mcp-dialect-guide": "server/managed/mcp/dialect-guide.mjs",
    "mcp-authoring-tools": "server/managed/mcp/authoring-tools.mjs",
    "tables-and-keys-erd": "server/tables-and-keys-erd.mjs",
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
  // Since 1.2.0: the base workspace folder (its starters, examples and templates; the base has no
  // components), the base design catalog, the release design file list module the pack plugin
  // replaces, and the public folder the dev server serves. The pack plugin's module ids are
  // `coreFile("base-design-catalog") + "?raw"` and `coreFile("release-design-files")`.
  "base-workspace": "workspace",
  "base-design-catalog": "catalog/design.yaml",
  "release-design-files": "server/managed/release-design-files.mjs",
  public: "public",
  // Also since 1.2.0: the repository root itself (an absolute path without a trailing slash, for
  // reading a pack's own files beside the core), the folders of the kinds' node and edge
  // renderers, the whitepaper block stylesheet, the release catalog module (the importer the
  // build boundary resolves a pack's catalog files against), the base style profiles, the CSS
  // test loader a child process registers, the published schemas, and the base catalog's folder
  // file and parts folder.
  "repository-root": ".",
  "node-renderers": "src/nodes",
  "edge-renderers": "src/edges",
  "whitepaper-blocks": "src/managed/blocks/whitepaper-blocks.css",
  "release-catalog": "src/catalog/release-catalog.ts",
  "base-style-profiles": "src/style/profiles",
  "css-test-loader": "scripts/register-css-test-loader.mjs",
  "dialect-schema.v1": "schema/arch-diagram.v1.schema.json",
  "dialect-schema.v2": "schema/arch-diagram.v2.schema.json",
  "story-template-schema": "schema/story-template.v1.json",
  "base-catalog-folders": "catalog/.folders.yaml",
  "base-catalog-parts": "catalog/parts",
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
