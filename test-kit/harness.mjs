// The pack test kit's harnesses and authoring (docs/organization-pack.md, "The pack test kit",
// "Harnesses and authoring"): the organization words, the authoring package as the pack
// builds it, the layout measurement harness and the pack's catalog curation.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPack } from "./core.mjs";
import { dataRoot } from "./data.mjs";
import { PackTestKitError } from "./errors.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

/** The organization words every pack's guard section declares. */
export async function organizationWords() {
  const { readGuard } = await import(
    pathToFileURL(join(root, "scripts/check-organization-words.mjs")).href
  );
  return readGuard(root).words.filter((word) => word.trim().length > 0);
}

const authoringTool = () =>
  import(pathToFileURL(join(root, "scripts/authoring-package.mjs")).href);

const authoringGuidance = () =>
  import(pathToFileURL(join(root, "server/authoring-guidance.mjs")).href);

/**
 * The authoring package as the active pack (`env` chooses it, as the build does) builds it, as
 * `node scripts/authoring-package.mjs build` writes it: its pack `markers` (key to text), its
 * `author` (the plugin author), its `files` (`{ path, content, … }`) and the whole validated
 * `bundle` (since 1.1.0: `env`, `author`, `bundle`). Since 1.1.0 also `render(text)`, a text
 * with the pack's `{{pack:<key>}}` markers replaced as the served skills are, and
 * `check(bundle?)`, `node scripts/authoring-package.mjs check` for `bundle` (default: this
 * package) read back as the command reads its file: its `sha256`, or a throw naming why.
 */
export async function authoringPackage({ env } = {}) {
  const [{ build, check, packBuildOptions }, { renderPackMarkers }] =
    await Promise.all([authoringTool(), authoringGuidance()]);
  const options = await packBuildOptions(root, env ? { env } : {});
  const bundle = build(dataRoot("authoring", root), options);
  return {
    markers: options.markers,
    author: options.author,
    files: bundle.files,
    bundle,
    render: (text) => renderPackMarkers(text, options.markers),
    check: (other = bundle) =>
      check(
        JSON.parse(JSON.stringify(other)),
        dataRoot("authoring", root),
        options,
      ),
  };
}

/**
 * `node scripts/authoring-package.mjs check` for a bundle (since 1.1.0): validates it and
 * compares it with the package the active pack (`env`) builds now. Returns the bundle's
 * `sha256`; a corrupt or stale bundle throws, naming why.
 */
export async function checkAuthoringPackage(bundle, { env } = {}) {
  const { check, packBuildOptions } = await authoringTool();
  return check(
    bundle,
    dataRoot("authoring", root),
    await packBuildOptions(root, env ? { env } : {}),
  );
}

/**
 * The measurement scripts behind layoutHarness(), each with the names the harness publishes
 * from it. They import only kit modules (the fixture layers, test-kit/data.mjs and the kit's
 * Vite test server), so the builder image carries and runs them with their fixtures staged
 * under test-kit/data/; a tree without a script refuses, naming it.
 */
const MEASUREMENT = {
  kindBaseline: "scripts/kind-baseline.mjs",
  layoutBaseline: "scripts/layout-baseline.mjs",
  layoutQuality: "scripts/layout-quality.mjs",
  acts: "scripts/acts-measure.mjs",
};
const MEASUREMENT_NAMES = {
  kindBaseline: [
    "corpusDir",
    "inputs",
    "frozenCatalog",
    "loadApi",
    "compile",
    "snapshotAll",
    "readBaseline",
    "diffSnapshots",
  ],
  layoutBaseline: [
    "loadModules",
    "snapshotAll",
    "flatten",
    "readBaseline",
    "diffSnapshots",
  ],
  layoutQuality: ["openHarness"],
  acts: ["loadMeasure"],
};

/**
 * The layout measurement harness of the active pack's diagrams (since 1.1.0), as the core's
 * measurement scripts give it, each group frozen:
 *
 *   kindBaseline     corpusDir, inputs(), frozenCatalog(), loadApi(), compile(api, text,
 *                    catalog), snapshotAll(api?), readBaseline(), diffSnapshots(expected, actual)
 *   layoutBaseline   loadModules(), snapshotAll(modules), flatten(files), readBaseline(),
 *                    diffSnapshots(expected, actual)
 *   layoutQuality    openHarness(modules?): `{ analyze(text, direction), close() }`
 *   acts             loadMeasure(): `{ measure(text, direction), close(), api, load }`
 *
 * The scripts layer the active pack's fixtures when they load, once per process, so `id` may
 * only name the active pack; another id is refused (run the check with that pack active).
 */
export async function layoutHarness({ id } = {}) {
  const active = (await loadPack()).id;
  if (id !== undefined && id !== active)
    throw new PackTestKitError(
      `layoutHarness({ id: "${id}" }) measures the active pack only (active: ${active}); run the check with ATLAS_PACK=${id}`,
    );
  const groups = {};
  for (const [group, path] of Object.entries(MEASUREMENT)) {
    if (!existsSync(join(root, path)))
      throw new PackTestKitError(
        `layoutHarness() needs ${path}, which this tree does not carry`,
      );
    const module = await import(pathToFileURL(join(root, path)).href);
    groups[group] = Object.freeze(
      Object.fromEntries(
        MEASUREMENT_NAMES[group].map((name) => [name, module[name]]),
      ),
    );
  }
  return Object.freeze(groups);
}

/**
 * `curateCatalog(provenance?, { id? })` (since 1.1.0): the active pack's curated catalog as
 * `node scripts/curate-pack-catalog.mjs` regenerates it (docs/organization-pack.md, "Curation
 * tooling"), without writing anything: one `{ path, file, text }` per file the command writes,
 * `path` its repository path, `file` the file it writes, `text` the regenerated text. Curation
 * reads `provenance` (default: a fresh copy of the pack's recorded provenance manifest) and
 * records each icon's catalog entry and folder in it, as the command does. The curation reads the
 * active pack, so `id` may only name it; a pack without a curation is refused by the core
 * (`PackCurationError`).
 */
export async function curateCatalog(provenance, { id } = {}) {
  const active = (await loadPack()).id;
  if (id !== undefined && id !== active)
    throw new PackTestKitError(
      `curateCatalog({ id: "${id}" }) curates the active pack only (active: ${active}); run the check with ATLAS_PACK=${id}`,
    );
  for (const path of [
    "scripts/curate-pack-catalog.mjs",
    "scripts/pack-curation.mjs",
  ])
    if (!existsSync(join(root, path)))
      throw new PackTestKitError(
        `curateCatalog() needs ${path}, which this tree does not carry`,
      );
  const [{ curatePackCatalog, packIconFile }, { packCuration }] =
    await Promise.all([
      import(pathToFileURL(join(root, "scripts/curate-pack-catalog.mjs")).href),
      import(pathToFileURL(join(root, "scripts/pack-curation.mjs")).href),
    ]);
  const manifest =
    provenance ??
    JSON.parse(
      readFileSync(packIconFile(root, packCuration(root).provenance), "utf8"),
    );
  return [...curatePackCatalog(root, manifest)].map(([path, text]) =>
    Object.freeze({ path, file: packIconFile(root, path), text }),
  );
}
