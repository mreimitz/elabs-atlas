// The pack test kit's fixture layers (kit-internal; a check reaches them through
// test-kit/fixtures.mjs, the core tests through scripts/tests/helpers/dialect-fixtures.mjs): the
// base fixtures layered with the files a pack keeps beside its checks, under
// `pack/<id>/checks/fixtures/` (docs/organization-pack.md, "Checks"). A fixture that only that
// pack's content makes meaningful lives there, so another pack (the neutral one included) never
// sees it.
//
//   dialect fixtures   src/spec/dialect/__fixtures__/         + pack/<id>/checks/fixtures/dialect/
//   kind corpus        scripts/fixtures/kind-baseline/corpus/ + pack/<id>/checks/fixtures/kind-baseline/corpus/
//   repository paths   tests/fixtures/<rel>, scripts/fixtures/<rel>, scripts/tests/fixtures/<rel>
//                                                             + pack/<id>/checks/fixtures/<rel>
//
// A name lives in one place only: the same relative path in both is refused, so a pack never
// silently replaces a base fixture. `layered…()` returns one temporary folder holding both, laid
// out like the base folder (removed when the process exits), for readers that walk a folder.
// `ATLAS_PACK` (or `env`, or `id`) chooses the pack, as the application resolves it.
//
// A base fixture the kit carries (test-kit/data.mjs, FIXTURE_DATA) is read at its checkout place
// in a source checkout and from the staged copy in the builder image. The core tests' names read
// any base fixture of the checkout; the kit's (`kit` below) read only the carried ones, so a
// check reads the same fixtures in a source checkout as in the builder image.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { carries, dataRoot, FIXTURE_DATA } from "../data.mjs";
import { PackTestKitError } from "../errors.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

// The pack resolver is a core module: loaded at first use, never at import, so the kit loads
// wherever Atlas runs (test-kit/index.mjs). The fixture names are synchronous, so it is
// required (Node 22 loads an ES module without top-level await through require).
const require = createRequire(import.meta.url);
let packModule;
const organizationPack = () =>
  (packModule ??= require("../../server/organization-pack.mjs"));

export const BASE_DIALECT_FIXTURES = dataRoot("dialect");
export const BASE_KIND_CORPUS = join(dataRoot("kind-baseline"), "corpus");
const BASE_KIND_CATALOG = join(dataRoot("kind-baseline"), "catalog.json");

/**
 * The active pack's id: `id` when given (it must name a pack), else as
 * server/organization-pack.mjs resolves it from `env`.
 */
export function activePackId({ root = repoRoot, env = process.env, id } = {}) {
  const { OrganizationPackError, resolvePackId } = organizationPack();
  if (id === undefined) return resolvePackId({ root, env }).id;
  try {
    return resolvePackId({ root, env: { ATLAS_PACK: String(id) } }).id;
  } catch (error) {
    if (error instanceof OrganizationPackError)
      throw new PackTestKitError(`no pack "${id}": ${error.message}`);
    throw error;
  }
}

/** `pack/<id>/checks/fixtures/<rel>` of the active pack, whether or not it exists. */
export function packFixturesPath(rel = "", { root = repoRoot, env, id } = {}) {
  return join(
    root,
    "pack",
    activePackId({ root, env, id }),
    "checks/fixtures",
    rel,
  );
}

/** The layered sets: the base folder and its counterpart below the pack's checks/fixtures/. */
const SETS = {
  dialect: { base: BASE_DIALECT_FIXTURES, pack: "dialect" },
  corpus: { base: BASE_KIND_CORPUS, pack: "kind-baseline/corpus" },
  stories: { base: dataRoot("stories"), pack: "stories" },
  "story-ops": { base: dataRoot("story-ops"), pack: "story-ops" },
  presentations: { base: dataRoot("presentations"), pack: "presentations" },
};

/** `[base, pack]` folders of one set (`sub` inside each); the pack folder only when it exists. */
function dirsOf(set, sub = "", options = {}) {
  const base = join(SETS[set].base, sub);
  const pack = join(packFixturesPath(SETS[set].pack, options), sub);
  return existsSync(pack) ? [base, pack] : [base];
}

/** Every file below `dir`, as `/`-separated paths relative to it, sorted. */
function filesBelow(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(dir, join(entry.parentPath ?? entry.path, entry.name))
        .split("\\")
        .join("/"),
    )
    .sort();
}

/**
 * Every file of a set: `{ rel, file, origin }` with `origin` "base" or "pack", sorted by `rel`.
 * The same `rel` in both is refused.
 */
function entriesOf(set, options = {}) {
  const [base, pack] = dirsOf(set, "", options);
  const out = new Map();
  for (const rel of filesBelow(base))
    out.set(rel, { rel, file: join(base, rel), origin: "base" });
  for (const rel of pack ? filesBelow(pack) : []) {
    if (out.has(rel))
      throw new PackTestKitError(
        `${rel} is both a base fixture (${relative(repoRoot, base)}) and a pack fixture (${relative(repoRoot, pack)}); keep it in one place`,
      );
    out.set(rel, { rel, file: join(pack, rel), origin: "pack" });
  }
  return [...out.values()].sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

function pathOf(set, rel, options) {
  for (const dir of dirsOf(set, "", options)) {
    const file = join(dir, rel);
    if (existsSync(file)) return file;
  }
  throw new PackTestKitError(
    `No ${set} fixture ${rel} in ${dirsOf(set, "", options)
      .map((d) => relative(repoRoot, d))
      .join(
        " or ",
      )}${dirsOf(set, "", options).length === 1 ? " (the active pack has none)" : ""}`,
  );
}

/** File names directly inside `sub` of both folders, sorted (subfolders are not listed). */
function namesOf(set, sub, options) {
  const names = new Set();
  for (const dir of dirsOf(set, sub, options))
    if (existsSync(dir))
      for (const entry of readdirSync(dir, { withFileTypes: true }))
        if (entry.isFile()) names.add(entry.name);
  return [...names].sort();
}

const layeredCache = new Map();

/** The temporary folders this process made; one exit hook removes them all. */
const temporary = new Set();
function temporaryDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  if (temporary.size === 0)
    process.once("exit", () => {
      for (const made of temporary)
        rmSync(made, { recursive: true, force: true });
    });
  temporary.add(dir);
  return dir;
}

/** One temporary folder laid out like set `set`'s base folder, with the pack's files. */
export function layeredOf(set, options = {}) {
  const key = `${set}\u0000${activePackId(options)}`;
  if (layeredCache.has(key)) return layeredCache.get(key);
  const entries = entriesOf(set, options);
  const out = temporaryDir(`atlas-layered-${set}-`);
  for (const { rel, file } of entries) {
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    cpSync(file, join(out, rel));
  }
  layeredCache.set(key, out);
  return out;
}

/** `[base, pack]` folders of one layered set, the pack's whether or not it exists. */
export const layersOf = (set, options = {}) => [
  SETS[set].base,
  packFixturesPath(SETS[set].pack, options),
];

// ── Dialect fixtures ─────────────────────────────────────────────────────────────────────────

/** The folders that hold dialect fixtures (`sub`, such as "illustration", inside each). */
export const dialectFixtureDirs = (sub = "", options) =>
  dirsOf("dialect", sub, options);

/** Where a dialect fixture is (`valid-min.yaml`, `illustration/rag.yaml`): base first, then the pack. */
export const dialectFixturePath = (name, options) =>
  pathOf("dialect", name, options);

export const readDialectFixture = (name, options) =>
  readFile(dialectFixturePath(name, options), "utf8");

export const readDialectFixtureSync = (name, options) =>
  readFileSync(dialectFixturePath(name, options), "utf8");

/** Dialect fixture file names directly in `sub` ("" or "illustration"), base and pack, sorted. */
export const listDialectFixtures = (sub = "", options) =>
  namesOf("dialect", sub, options);

/** Every dialect fixture: `{ rel, file, origin }`, sorted by `rel`. */
export const dialectFixtureEntries = (options) => entriesOf("dialect", options);

/** One temporary folder laid out like src/spec/dialect/__fixtures__/ with the pack's fixtures. */
export const layeredDialectFixtures = (options) =>
  layeredOf("dialect", options);

// ── Frozen kind-baseline corpus ──────────────────────────────────────────────────────────────

export const corpusDirs = (sub = "", options) => dirsOf("corpus", sub, options);

/** Where a frozen corpus file is (`examples/lakehouse-aws.yaml`): base first, then the pack. */
export const corpusPath = (rel, options) => pathOf("corpus", rel, options);

/** Every frozen corpus file: `{ rel, file, origin }`, sorted by `rel`. */
export const corpusEntries = (options) => entriesOf("corpus", options);

/** One temporary folder laid out like the frozen corpus, with the pack's corpus files. */
export const layeredCorpus = (options) => layeredOf("corpus", options);

/** `[base, pack]` files of the frozen kind-baseline catalog, the pack's whether or not it exists. */
export const kindCatalogLayers = (options = {}) => [
  BASE_KIND_CATALOG,
  packFixturesPath("kind-baseline/catalog.json", options),
];

/**
 * The frozen kind-baseline catalog as one temporary JSON file: the base `catalog.json` entries
 * and the active pack's, sorted by name (what scripts/kind-baseline.mjs `frozenCatalog()` reads).
 */
export function layeredKindCatalog(options = {}) {
  const key = `catalog\u0000${activePackId(options)}`;
  if (layeredCache.has(key)) return layeredCache.get(key);
  const read = (file) =>
    existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const entries = kindCatalogLayers(options)
    .flatMap(read)
    .sort((a, b) => a.name.localeCompare(b.name));
  const dir = temporaryDir("atlas-layered-catalog-");
  const out = join(dir, "catalog.json");
  writeFileSync(out, `${JSON.stringify(entries, null, 2)}\n`);
  layeredCache.set(key, out);
  return out;
}

// ── Repository test fixtures (tests/fixtures/, scripts/fixtures/, scripts/tests/fixtures/) ───
//
// The organization's own presentation, the outputs recorded from it and its own diagrams live in
// its pack at the same sub-path below `pack/<id>/checks/fixtures/`:
//
//   tests/fixtures/presentations/pilot-ai-analysis.md
//     → pack/<id>/checks/fixtures/presentations/pilot-ai-analysis.md
//   scripts/fixtures/layout-quality/answers-peers.yaml
//     → pack/<id>/checks/fixtures/layout-quality/answers-peers.yaml
//
// Readers name the repository path, as the fixture files themselves do (a story-ops case's
// `before` and `after`); the base file wins, then the active pack's. A name in both is refused.

/** The folders a repository fixture path starts with. */
export const FIXTURE_ROOTS = [
  "tests/fixtures/",
  "scripts/tests/fixtures/",
  "scripts/fixtures/",
];

/** `rel` below its fixtures root (`presentations/pilot-ai-analysis.md`), or a thrown error. */
function belowFixtureRoot(repoPath) {
  const path = repoPath.split("\\").join("/").replace(/^\.\//, "");
  const at = FIXTURE_ROOTS.find((prefix) => path.startsWith(prefix));
  if (!at)
    throw new PackTestKitError(
      `${repoPath} is not below a fixtures folder (${FIXTURE_ROOTS.join(", ")})`,
    );
  return path.slice(at.length);
}

/** The carried data set holding repository path `path` (a file or, with `dir`, a folder). */
function carriedSet(path, dir = false) {
  const clean = path.split("\\").join("/").replace(/^\.\//, "");
  for (const [name, set] of Object.entries(FIXTURE_DATA)) {
    const prefix = `${set.checkout}/`;
    if (dir && `${clean.replace(/\/?$/, "/")}` === prefix)
      return { name, rel: "" };
    if (clean.startsWith(prefix))
      return { name, rel: clean.slice(prefix.length) };
  }
  return null;
}

/**
 * The base file of repository fixture `repoPath`, or null. The core tests' view (`kit` false)
 * reads the checkout's file, else the staged copy; the kit's only a carried fixture.
 */
function baseFile(repoPath, kit) {
  const held = carriedSet(repoPath);
  const carried = held && carries(held.name, held.rel);
  if (!kit && existsSync(join(repoRoot, repoPath)))
    return join(repoRoot, repoPath);
  if (carried) return join(dataRoot(held.name), held.rel);
  return kit ? null : join(repoRoot, repoPath);
}

/** `[base, pack]` paths of the repository fixture `repoPath`, whether or not they exist. */
function fixtureCandidates(repoPath, options = {}, kit = false) {
  const pack = packFixturesPath(belowFixtureRoot(repoPath), options);
  const base = baseFile(repoPath, kit);
  if (base && existsSync(base) && existsSync(pack))
    throw new PackTestKitError(
      `${repoPath} is both a base fixture and a pack fixture (${relative(repoRoot, pack)}); keep it in one place`,
    );
  return base ? [base, pack] : [pack];
}

/** Whether the repository fixture `repoPath` exists in the base or in the active pack. */
export const hasTestFixture = (repoPath, options) =>
  fixtureCandidates(repoPath, options).some((file) => existsSync(file));

/** `testFixturePath` of the kit (`kit`: only the carried base fixtures). */
export function fixtureFile(repoPath, options, kit = false) {
  const candidates = fixtureCandidates(repoPath, options, kit);
  const found = candidates.find((file) => existsSync(file));
  if (found) return found;
  const [base, pack] =
    candidates.length === 2 ? candidates : [null, ...candidates];
  const uncarried =
    kit && existsSync(join(repoRoot, repoPath))
      ? '; the kit does not carry this core fixture into the builder image (docs/organization-pack.md, "Fixtures")'
      : "";
  throw new PackTestKitError(
    `No fixture ${repoPath}: ${base ? `neither ${relative(repoRoot, base)} nor ` : "not "}${relative(repoRoot, pack)} (the active pack, ${activePackId(options)}, has none)${uncarried}`,
  );
}

/**
 * The file of the repository fixture `repoPath` (`tests/fixtures/stories/reuse-host.md`): the
 * base file, else the active pack's copy; a thrown error naming both when neither exists.
 */
export const testFixturePath = (repoPath, options) =>
  fixtureFile(repoPath, options);

/** The text of the repository fixture `repoPath`, base or pack. */
export const readTestFixtureSync = (repoPath, options) =>
  readFileSync(testFixturePath(repoPath, options), "utf8");

export const readTestFixture = (repoPath, options) =>
  readFile(testFixturePath(repoPath, options), "utf8");

/**
 * The base folder of repository fixture folder `repoDir` and the filter of the names it shows:
 * the checkout's folder (core view, every name) or the carried set's folder (its names).
 */
function baseDir(repoDir, kit) {
  const own = join(repoRoot, repoDir);
  if (!kit && existsSync(own)) return { dir: own, shows: () => true };
  const held = carriedSet(repoDir, true);
  if (held) {
    const sub = held.rel.replace(/\/?$/, "/").replace(/^\/$/, "");
    return {
      dir: join(dataRoot(held.name), sub),
      shows: (name) => carries(held.name, `${sub}${name}`),
    };
  }
  return { dir: kit ? null : own, shows: () => true };
}

/** `testFixtureEntries` of the kit (`kit`: only the carried base fixtures). */
export function fixtureFolderEntries(repoDir, options = {}, kit = false) {
  const base = baseDir(repoDir, kit);
  const dirs = [
    [base.dir, base.shows],
    [
      packFixturesPath(belowFixtureRoot(repoDir.replace(/\/?$/, "/")), options),
      () => true,
    ],
  ];
  const out = new Map();
  for (const [dir, shows] of dirs) {
    if (!dir || !existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !shows(entry.name)) continue;
      if (out.has(entry.name))
        throw new PackTestKitError(
          `${repoDir.replace(/\/?$/, "/")}${entry.name} is both a base fixture and a pack fixture; keep it in one place`,
        );
      out.set(entry.name, { name: entry.name, file: join(dir, entry.name) });
    }
  }
  return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/**
 * File names directly inside the repository fixture folder `repoDir` (`tests/fixtures/story-ops/`)
 * and its counterpart in the active pack, sorted; `{ name, file }` with `file` the absolute path.
 */
export const testFixtureEntries = (repoDir, options) =>
  fixtureFolderEntries(repoDir, options);

/** File names of `testFixtureEntries(repoDir)`. */
export const listTestFixtures = (repoDir, options) =>
  testFixtureEntries(repoDir, options).map((entry) => entry.name);
