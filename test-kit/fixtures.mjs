// The pack test kit's fixtures (docs/organization-pack.md, "The pack test kit", "Fixtures"):
// the core fixtures layered with a pack's own `checks/fixtures/`, as the core tests read them.
// A base fixture is one the kit carries (test-kit/data.mjs, FIXTURE_DATA): read at its checkout
// place in a source checkout and from the staged copy in the builder image, so a check reads the
// same fixtures in both. A name in the base and in the pack is refused; so is every other misuse,
// with PackTestKitError. `id` names the pack whose fixtures are layered (default: the active
// pack, `ATLAS_PACK`).
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dataRoot } from "./data.mjs";
import { named, PackTestKitError } from "./errors.mjs";
import {
  FIXTURE_ROOTS,
  fixtureFile,
  fixtureFolderEntries,
  kindCatalogLayers,
  layeredKindCatalog,
  layeredOf,
  layersOf,
} from "./fixtures/layers.mjs";

/** The options a fixture name takes: only `id` (a pack id), checked before any read. */
function packOptions(options, extra = []) {
  if (options === undefined) return {};
  if (options === null || typeof options !== "object" || Array.isArray(options))
    throw new PackTestKitError("fixture options must be an object");
  for (const key of Object.keys(options))
    if (key !== "id" && !extra.includes(key))
      throw new PackTestKitError(`unknown fixture option "${key}"`);
  if (options.id !== undefined && typeof options.id !== "string")
    throw new PackTestKitError("fixture option id must be a pack id string");
  return options.id === undefined ? {} : { id: options.id };
}

/**
 * Repository fixture path `path` (`tests/fixtures/stories/minimal-mixed.md`) after checking it:
 * a `/`-separated relative path below a fixtures folder, without `..`, `.` or empty segments.
 */
function fixtureRepoPath(path, folder = false) {
  if (typeof path !== "string" || path === "")
    throw new PackTestKitError("a fixture path must be a non-empty string");
  const segments = (folder ? path.replace(/\/$/, "") : path).split("/");
  if (
    path.includes("\\") ||
    path.includes("\0") ||
    path.startsWith("/") ||
    segments.some((s) => s === "" || s === "." || s === "..")
  )
    throw new PackTestKitError(
      `unsafe fixture path "${path}" (a relative path with "/" separators and no ".." segment)`,
    );
  if (
    !FIXTURE_ROOTS.some(
      (root) => path.startsWith(root) && path.length > root.length,
    )
  )
    throw new PackTestKitError(
      `${path} is not below a fixtures folder (${FIXTURE_ROOTS.join(", ")})`,
    );
  return path;
}

/**
 * `fixturePath(path, { id? })`: the absolute path of repository fixture `path`: the carried base
 * file, else the pack's `checks/fixtures/<path below its fixtures folder>`.
 */
export function fixturePath(path, options) {
  return fixtureFile(fixtureRepoPath(path), packOptions(options), true);
}

/** `readFixture(path, { id? })`: the UTF-8 text of `fixturePath(path, { id })`. */
export async function readFixture(path, options) {
  return readFile(fixturePath(path, options), "utf8");
}

/** `readFixtureSync(path, { id? })`: the UTF-8 text of `fixturePath(path, { id })`, read synchronously. */
export function readFixtureSync(path, options) {
  return readFileSync(fixturePath(path, options), "utf8");
}

/**
 * `fixtureEntries(dir, { id? })`: the files directly in repository fixture folder `dir`
 * (`tests/fixtures/story-ops/`) and in its pack counterpart, `{ name, file }` sorted by name.
 */
export function fixtureEntries(dir, options) {
  const folder = fixtureRepoPath(dir, true);
  return fixtureFolderEntries(folder, packOptions(options), true);
}

/** The layered sets by published name: the layers' set (none: the kind catalog file). */
const SETS = Object.freeze({
  dialect: "dialect",
  "kind-corpus": "corpus",
  "kind-catalog": null,
  stories: "stories",
  "story-operations": "story-ops",
  presentations: "presentations",
});
const LAYERS = ["both", "base", "pack"];

/**
 * `fixtureSet(name, { id?, layer? })`: the absolute path of a whole fixture set. `layer` "both"
 * (the default) is one temporary folder laid out like the base folder holding the base and the
 * pack's files (for `kind-catalog`, one merged `catalog.json`); "base" the base folder (file);
 * "pack" the pack's folder (file), whether or not it exists.
 */
export function fixtureSet(name, options) {
  const set = named(SETS, "fixture set", name);
  const pack = packOptions(options, ["layer"]);
  const layer = options?.layer ?? "both";
  if (!LAYERS.includes(layer))
    throw new PackTestKitError(
      `fixture set layer "${layer}" is not one of ${LAYERS.join(", ")}`,
    );
  if (layer === "both")
    return set ? layeredOf(set, pack) : layeredKindCatalog(pack);
  const [base, own] = set ? layersOf(set, pack) : kindCatalogLayers(pack);
  return layer === "base" ? base : own;
}

/** The JavaScript fixture modules by name: the kit's own module, or a carried data file. */
const MODULES = Object.freeze({
  "story-fixtures": { kit: "fixtures/stories.mjs" },
  "managed-ui-collab": { kit: "fixtures/modules/managed-ui-collab.mjs" },
  "til-layers-embed": { data: "story-player", file: "til-layers-embed.mjs" },
  "slide-scene": { data: "story-player", file: "slide-scene.mjs" },
  "canvas-scenes": { data: "story-player", file: "canvas-scenes.mjs" },
  "story-template-harness": {
    data: "story-template-harness",
    file: "fixtures.mjs",
  },
});

/** `fixtureModule(name)`: the namespace of JavaScript fixture module `name`. */
export async function fixtureModule(name) {
  const entry = named(MODULES, "fixture module", name);
  const url = entry.kit
    ? new URL(`./${entry.kit}`, import.meta.url)
    : pathToFileURL(join(dataRoot(entry.data), entry.file));
  if (entry.data && !existsSync(url))
    throw new PackTestKitError(
      `fixture module "${name}" is missing (${entry.data}/${entry.file} is not staged)`,
    );
  return import(url.href);
}
