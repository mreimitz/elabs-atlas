// The pack test kit's pack build results (docs/organization-pack.md, "The pack test kit", "Pack
// build results"): what the build makes of a pack, read the way the build reads it. Each name
// calls the build's own function; none re-implements what the build does.
//
// `packIcons`, `packModule` and `catalogTexts` take the pack as an argument in the core, so any
// pack `id` works. `catalogRead`, `starterContent` and `releaseIcons` call core code that reads
// the pack the process loaded (ATLAS_PACK) once per process: they refuse any other `id`, naming
// the pack the check has to run with. `packStarterContent` stages another pack's starter tree in
// a child process with that pack active, as the build of that pack would.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PackTestKitError, named } from "./errors.mjs";
import { loadPack } from "./core.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

const at = (path) => import(pathToFileURL(join(root, path)).href);

/** A core file the name needs, or a refusal naming the file this tree does not carry. */
function needs(call, path) {
  if (!existsSync(join(root, path)))
    throw new PackTestKitError(
      `${call} needs ${path}, which this tree does not carry`,
    );
  return path;
}

/** The pack `id` (or the active pack) when it is the active pack; any other is refused. */
async function activeOnly(call, id) {
  const active = (await loadPack()).id;
  if (id !== undefined && id !== active)
    throw new PackTestKitError(
      `${call} reads the pack this process loaded ("${active}") and cannot read pack "${id}"; run the check with ATLAS_PACK=${id}`,
    );
  return active;
}

/** The throwaway folders this process made; one exit hook removes them all. */
const scratchDirs = new Set();

/** A throwaway folder, removed when the process exits. */
function scratch(prefix) {
  const dir = mkdtempSync(join(tmpdir(), `atlas-pack-kit-${prefix}-`));
  if (scratchDirs.size === 0)
    process.once("exit", () => {
      for (const made of scratchDirs)
        rmSync(made, { recursive: true, force: true });
    });
  scratchDirs.add(dir);
  return dir;
}

/**
 * An icon URL path the app serves (`/icons/<set>/<file>`) or an icon set's folder
 * (`/icons/<set>`), or a refusal.
 */
function iconUrlPath(urlPath) {
  const text = String(urlPath);
  const parts = text.split("/");
  if (
    parts[0] !== "" ||
    parts[1] !== "icons" ||
    parts.length < 3 ||
    parts.slice(2).some((p) => p === "" || p === "." || p === "..") ||
    /[\\\0]/.test(text)
  )
    throw new PackTestKitError(
      `packIcons().file("${text}"): not an icon URL path (/icons/<set>/<file>) or an icon set's folder (/icons/<set>)`,
    );
  return text;
}

/**
 * `packIcons({ id? })`: the icons a build with the pack ships. `index` is the whole icon index
 * (the base index with the pack's sets), `indexText` its text as the build writes it, and
 * `file(urlPath)` the absolute file behind an icon URL path (`/icons/<set>/<file>`, a folder of a
 * set too) or the folder of icon set `/icons/<set>`, or null when there is none. A design piece
 * (`/icons/design/<name>`) the pack declares is the pack's artwork file, as the dev server serves
 * it and the release build writes it over the base piece (1.0 returned the base copy for a piece the pack declares; corrected in 1.1.0); any other is the base file.
 */
export async function packIcons({ id } = {}) {
  const pack = await loadPack({ id });
  const [{ layeredIconIndex, iconIndexText, shippedIconFile }, decorations] =
    await Promise.all([
      at("server/organization-pack-plugin.mjs"),
      at("server/organization-pack-decorations.mjs"),
    ]);
  const index = layeredIconIndex(pack);
  let artwork = null;
  return Object.freeze({
    index,
    indexText: iconIndexText(index),
    file(urlPath) {
      const path = iconUrlPath(urlPath);
      // The pack's declared pieces, read at the first design URL (a broken piece throws there).
      artwork ??= path.startsWith(decorations.DESIGN_URL_FOLDER)
        ? decorations.packDesignArtwork(pack)
        : null;
      const file =
        artwork?.find(({ url }) => url === path)?.file ??
        shippedIconFile(pack, path);
      return existsSync(file) ? file : null;
    },
  });
}

/** The build module names `packModule` gives, each to the source the build makes. */
const PACK_MODULES = Object.freeze({
  browser: (plugin, pack) =>
    plugin.packModule(pack, plugin.PACK_MODULE, { asset: "node" }),
  // In plain Node the stylesheets are not modules: the module has no exports, as the test
  // loader serves it.
  styles: (plugin, pack) =>
    plugin.packModule(pack, plugin.PACK_STYLES_MODULE, { asset: "node" }),
  server: (plugin, pack) =>
    plugin.packModule(pack, plugin.PACK_SERVER_MODULE, { asset: "node" }),
  curation: (plugin, pack) =>
    plugin.packModule(pack, plugin.PACK_CURATION_MODULE, { asset: "node" }),
  "design-files": async (_plugin, pack) =>
    (
      await at("server/organization-pack-decorations.mjs")
    ).releaseDesignFilesSource(pack),
  "base-theme-data": (plugin, pack) => plugin.baseThemeDataSource(pack),
});

/**
 * `packModule(name, { id? })`: a build module of the pack as plain Node imports it (the module
 * namespace): `browser`, `styles`, `server`, `curation`, `design-files`, `base-theme-data`.
 */
export async function packModule(name, { id } = {}) {
  const source = named(PACK_MODULES, "pack module", name);
  const pack = await loadPack({ id });
  const plugin = await at("server/organization-pack-plugin.mjs");
  const text = await source(plugin, pack);
  return import(`data:text/javascript,${encodeURIComponent(text)}`);
}

/**
 * `catalogTexts({ id? })`: the release catalog texts (vendors, parts, hierarchy) with the pack's
 * pieces layered over the base catalog.
 */
export async function catalogTexts({ id } = {}) {
  const { layeredCatalogTexts } = await at("server/pack-catalog-files.mjs");
  return layeredCatalogTexts({
    root,
    env: id === undefined ? process.env : { ...process.env, ATLAS_PACK: id },
  });
}

/**
 * `catalogRead({ id? })`: the catalog as the server's file reader reads it, `{ readAll(iconNames) }`
 * (server/catalog-fs.mjs). Active pack only.
 */
export async function catalogRead({ id } = {}) {
  await activeOnly("catalogRead()", id);
  const reader = await at(needs("catalogRead()", "server/catalog-fs.mjs"));
  return Object.freeze({ readAll: (iconNames) => reader.readAll(iconNames) });
}

/**
 * `starterContent({ id? })`: the starter tree the build stages, written to a throwaway folder:
 * `{ dir, paths, files, designContent, projectFiles }` — the folder, the staged paths below it
 * (sorted), the starter files as `workspace/<key>`, the generated designs (a Map from staged path
 * to text) and the staged paths of the starter projects. Active pack only.
 */
export async function starterContent({ id } = {}) {
  await activeOnly("starterContent()", id);
  const build = await at("scripts/build-managed.mjs");
  const dir = scratch("starters");
  const out = join(dir, "starter-content");
  const env = process.env;
  const paths = await build.stageStarterContent({
    outDir: out,
    from: root,
    env,
  });
  return {
    dir: out,
    paths,
    files: await build.starterContentFiles(root, { env }),
    designContent: await build.starterDesignContent(root, { env }),
    projectFiles: await build.starterProjectFiles(root),
  };
}

/** The child process that stages a pack's starter content (`packStarterContent`). */
const STAGE_STARTERS = `
const [, buildUrl, from, outDir, resultFile] = process.argv;
const { writeFileSync } = await import("node:fs");
const build = await import(buildUrl);
const env = process.env;
const paths = await build.stageStarterContent({ outDir, from, env });
writeFileSync(resultFile, JSON.stringify({
  paths,
  files: await build.starterContentFiles(from, { env }),
  designContent: [...(await build.starterDesignContent(from, { env }))],
  projectFiles: await build.starterProjectFiles(from),
}));
`;

/**
 * `packStarterContent({ id? })` (since 1.1.0): `starterContent()` for any pack of the checkout,
 * the same `{ dir, paths, files, designContent, projectFiles }`. The active pack (or no `id`) is
 * `starterContent()` itself; another pack is staged by the build's own functions in a child
 * process with `ATLAS_PACK=<id>`, since the build reads some of its pack once per process.
 */
export async function packStarterContent({ id } = {}) {
  const pack = await loadPack({ id });
  if (pack.id === (await loadPack()).id) return starterContent();
  const build = needs("packStarterContent()", "scripts/build-managed.mjs");
  const dir = scratch("starters");
  const out = join(dir, "starter-content");
  const result = join(dir, "result.json");
  await new Promise((done, fail) =>
    execFile(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        STAGE_STARTERS,
        pathToFileURL(join(root, build)).href,
        root,
        out,
        result,
      ],
      {
        cwd: root,
        env: { ...process.env, ATLAS_PACK: pack.id },
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, _stdout, stderr) =>
        error
          ? fail(
              new Error(
                `packStarterContent({ id: "${pack.id}" }): the build's starter staging failed: ${String(stderr).trim() || error.message}`,
              ),
            )
          : done(),
    ),
  );
  const staged = JSON.parse(readFileSync(result, "utf8"));
  return {
    dir: out,
    paths: staged.paths,
    files: staged.files,
    designContent: new Map(staged.designContent),
    projectFiles: staged.projectFiles,
  };
}

/**
 * `releaseIcons({ id? })`: the icons folder the release build writes (the base icons, the pack's
 * sets, the design artwork and the repainted drawings), in a throwaway folder; returns
 * `{ dir, files }`, `files` the paths below `dir` with `/` separators, sorted. Active pack only.
 */
export async function releaseIcons({ id } = {}) {
  await activeOnly("releaseIcons()", id);
  const { writeReleaseIcons } = await at("scripts/build-managed.mjs");
  const outDir = scratch("icons");
  await writeReleaseIcons({ from: root, outDir });
  const dir = join(outDir, "icons");
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"),
    )
    .sort();
  return { dir, files };
}

/**
 * `buildBoundary()`: the production build's boundary, the Vite plugin that refuses a source
 * outside what the release admits (scripts/build-managed.mjs `managedBuildBoundary`).
 */
export async function buildBoundary() {
  return (await at("scripts/build-managed.mjs")).managedBuildBoundary();
}
