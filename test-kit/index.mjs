// The pack test kit (`@atlas/pack-test-kit`, docs/organization-pack.md, "Checks" and "The pack
// test kit"): the only module a pack's own checks (`pack/<id>/checks/`) may import besides Node's
// built-in modules and files of their own checks folder. `atlas pack check` refuses a check that
// imports anything else, naming the import.
//
// The kit names what a check may reach: the active pack as the build sees it, a pack's files, a
// published list of core modules by name (`core`), of Vite-loaded source modules by name
// (`testServer().load`), of core data files by name (`coreFile`), and a few prepared views. A
// name stays as long as the kit's major version does; the path behind it is the core's business.
// Every core module is imported lazily, so the kit loads wherever Atlas runs (the builder image
// carries no core tests; a name whose file is absent fails when it is asked for, naming it).
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/** The kit's own version: removing or renaming a published name needs a new major version. */
export const KIT_VERSION = "1.1.0";

/** The core modules a check may import with `core(name)`, name to repository path or package. */
export const CORE_MODULES = Object.freeze({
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
  // Source checkout only: the presentation fixture comparison of the core tests.
  "presentation-fixtures": "scripts/tests/helpers/presentation-fixtures.mjs",
  yaml: "yaml",
});

/** The source modules `testServer().load(name)` loads through Vite, name to repository path. */
export const SERVER_MODULES = Object.freeze({
  "kind-chrome": "src/chrome/kind-chrome.ts",
  "release-notes": "src/settings/release-notes.ts",
  // Source checkout only: the starter compile entries of the core tests.
  "tree-starters-entry": "scripts/tests/fixtures/tree-starters-entry.ts",
  "marketecture-entry": "scripts/tests/fixtures/marketecture-entry.ts",
});

/** The core files and folders `coreFile(name)` names, name to repository path. */
export const CORE_FILES = Object.freeze({
  "base-starters": "workspace/starters",
  "design-artwork": "public/icons/design",
  "served-skills": "mcp/skills",
  "default-tokens.light":
    "node_modules/@elabs-ai/components-tokens/dist/themes/light.css",
  "default-tokens.dark":
    "node_modules/@elabs-ai/components-tokens/dist/themes/dark.css",
});

/** A use of the kit it does not offer: an unknown name. */
export class PackTestKitError extends Error {
  constructor(message) {
    super(`Pack test kit: ${message}`);
    this.name = "PackTestKitError";
  }
}

const named = (list, kind, name) => {
  if (!Object.hasOwn(list, name))
    throw new PackTestKitError(
      `${kind} "${name}" is not published (published: ${Object.keys(list).join(", ")})`,
    );
  return list[name];
};

/** A named core module (CORE_MODULES), imported in plain Node; a bare name is a package. */
export function core(name) {
  const path = named(CORE_MODULES, "core module", name);
  return import(
    path.includes("/") ? pathToFileURL(join(root, path)).href : path
  );
}

/** The absolute path of a named core file or folder (CORE_FILES). */
export function coreFile(name) {
  return join(root, named(CORE_FILES, "core file", name));
}

/** The active pack (`ATLAS_PACK` or the default rule), or pack `id`, as the build loads it. */
export async function loadPack({ id, env = process.env } = {}) {
  const { loadOrganizationPack } = await core("organization-pack");
  return loadOrganizationPack({ root, env, ...(id ? { id } : {}), log: null });
}

/** The ids of every pack present in this checkout, sorted. */
export function packs() {
  let entries;
  try {
    entries = readdirSync(join(root, "pack"), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(
      (entry) => entry.isDirectory() && /^[a-z0-9][a-z0-9-]*$/.test(entry.name),
    )
    .map((entry) => entry.name)
    .sort();
}

/**
 * The absolute path of `path` inside pack `id` (default: the active pack). With `layered` (the
 * default) a file the pack lacks is the neutral pack's, as the layering rule reads it. Null when
 * neither holds the file.
 */
export async function packFile(path, { id, layered = true, env } = {}) {
  if (
    typeof path !== "string" ||
    path.startsWith("/") ||
    path.split("/").includes("..")
  )
    throw new PackTestKitError(`"${path}" is not a path inside a pack`);
  const { existsSync } = await import("node:fs");
  const pack = id ?? (await loadPack({ env })).id;
  const own = join(root, "pack", pack, path);
  if (existsSync(own)) return own;
  const base = join(root, "pack", "neutral", path);
  return layered && existsSync(base) ? base : null;
}

/**
 * A Vite test server over the source tree: `load(name)` loads a module of SERVER_MODULES; call
 * `close()` when done (for example in `after`). Each server has its own cache and opens no socket.
 */
export async function testServer() {
  const { createServer, mergeConfig } = await import("vite");
  const cacheDir = mkdtempSync(join(tmpdir(), "atlas-pack-kit-vite-"));
  let server;
  try {
    server = await createServer(
      mergeConfig(
        {
          root,
          configFile: false,
          logLevel: "error",
          appType: "custom",
          cacheDir,
          optimizeDeps: { noDiscovery: true, include: [] },
          server: { middlewareMode: true, hmr: false, ws: false },
        },
        {},
      ),
    );
  } catch (error) {
    rmSync(cacheDir, { recursive: true, force: true });
    throw error;
  }
  return {
    load: (name) =>
      server.ssrLoadModule(
        join(root, named(SERVER_MODULES, "server module", name)),
      ),
    async close() {
      try {
        await server.close();
      } finally {
        rmSync(cacheDir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * The starter content as the seed and New diagram see it: the base workspace/ with the active
 * pack's starters folder layered over it, copied into a throwaway folder laid out like
 * workspace/ (removed when the process exits). Returns the folder.
 */
export async function workspace({ env = process.env } = {}) {
  const pack = await loadPack({ env });
  const { layeredStarterContent, layeredStarters } =
    await core("pack-starters");
  const out = mkdtempSync(join(tmpdir(), "atlas-pack-kit-workspace-"));
  process.once("exit", () => rmSync(out, { recursive: true, force: true }));
  for (const { key, file } of [
    ...layeredStarterContent({ root, pack }),
    ...layeredStarters({ root, pack }),
  ]) {
    mkdirSync(dirname(join(out, key)), { recursive: true });
    cpSync(file, join(out, key));
  }
  return out;
}

/** The release design catalog text (`catalog/design.yaml` with the pack's pieces). */
export async function designText({ id, env } = {}) {
  const [pack, { layeredDesignCatalogText }] = await Promise.all([
    loadPack({ id, env }),
    core("pack-decorations"),
  ]);
  return layeredDesignCatalogText({ root, pack });
}

/** Every design file served at /icons/design/, name (`<slug>.<ext>`) to absolute path. */
export async function designFiles({ id, env } = {}) {
  const [pack, { BASE_DESIGN_ARTWORK, packDesignArtwork }] = await Promise.all([
    loadPack({ id, env }),
    core("pack-decorations"),
  ]);
  const files = new Map();
  for (const name of readdirSync(join(root, BASE_DESIGN_ARTWORK)))
    files.set(name, join(root, BASE_DESIGN_ARTWORK, name));
  for (const { name, file } of packDesignArtwork(pack)) files.set(name, file);
  return files;
}

/** The catalog entries the active pack's starter products add (the build's view). */
export async function starterCatalogEntries({ env } = {}) {
  const { starterCatalogEntries: entries } = await import(
    pathToFileURL(join(root, "scripts/build-managed.mjs")).href
  );
  return entries(root, env ? { env } : {});
}

/** The organization words every pack's guard section declares (source checkout only). */
export async function organizationWords() {
  const { readGuard } = await import(
    pathToFileURL(join(root, "scripts/check-organization-words.mjs")).href
  );
  return readGuard(root).words.filter((word) => word.trim().length > 0);
}

/**
 * The authoring package as the active pack builds it (source checkout only): its pack
 * `markers` (key to text) and its `files` (`{ path, content }`).
 */
export async function authoringPackage() {
  const { build, packBuildOptions } = await import(
    pathToFileURL(join(root, "scripts/authoring-package.mjs")).href
  );
  const options = await packBuildOptions(root);
  return { markers: options.markers, files: build(root, options).files };
}

/** Stable print validation for source-free edition checks. No browser or core paths needed. */
export async function validateDocumentPrint({ designText, documentText }) {
  const [
    { parseDocumentDesign },
    { parseDocumentBody },
    { documentPrintVariables },
  ] = await Promise.all([
    import("../server/managed/document-design.mjs"),
    import("../server/managed/document-references.mjs"),
    import("../server/managed/document-print-metrics.mjs"),
  ]);
  const design = parseDocumentDesign(designText);
  const document = parseDocumentBody(documentText);
  return {
    ok:
      !design.diagnostics.some((d) => d.severity === "error") &&
      !document.diagnostics.some((d) => d.severity === "error"),
    design: {
      ...design,
      variables: design.manifest ? documentPrintVariables(design.manifest) : {},
    },
    document: { diagnostics: document.diagnostics },
  };
}
