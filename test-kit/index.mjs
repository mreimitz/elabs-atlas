// The pack test kit (`@atlas/pack-test-kit`, docs/organization-pack.md, "Checks" and "The pack
// test kit"): the only module a pack's own checks (`pack/<id>/checks/`) may import besides Node's
// built-in modules and files of their own checks folder. `atlas pack check` refuses a check that
// imports anything else, naming the import.
//
// This file is the kit's contract: KIT_VERSION, the 1.0 prepared views defined below, and one
// re-export per capability module (core.mjs, server.mjs, render.mjs, fixtures.mjs,
// build-results.mjs, validation.mjs, harness.mjs). A capability adds or renames its names in its
// own module; the façade names live in surfaces/node.mjs and surfaces/vite.mjs. A planned name
// is published already and refuses with PackTestKitError until it ships (errors.mjs).
//
// The kit names what a check may reach: the active pack as the build sees it, a pack's files, a
// published list of core modules by name (`core`), of Vite-loaded source modules by name
// (`testServer().load`), of core data files by name (`coreFile`), and a few prepared views. A
// name stays as long as the kit's major version does; the path behind it is the core's business.
// Every core module is imported lazily, so the kit loads wherever Atlas runs (the builder image
// carries no core tests; a name whose file is absent fails when it is asked for, naming it). The
// data the kit reads that the builder keeps out of /app (the authoring package's sources, the
// presentation fixtures) is staged in the builder at test-kit/data/ (test-kit/data.mjs).
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { core, loadPack } from "./core.mjs";
import { PackTestKitError } from "./errors.mjs";

export { PackTestKitError } from "./errors.mjs";
export * from "./core.mjs";
export * from "./server.mjs";
export * from "./render.mjs";
export * from "./fixtures.mjs";
export * from "./build-results.mjs";
export * from "./validation.mjs";
export * from "./harness.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

/** The kit's own version: removing or renaming a published name needs a new major version. */
export const KIT_VERSION = "1.1.0";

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
