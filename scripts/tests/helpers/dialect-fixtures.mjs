// The dialect fixtures and the frozen kind-baseline corpus as the tests see them: the base files
// in the repository plus the files the active organization pack keeps beside its checks, under
// `pack/<id>/checks/fixtures/` (docs/organization-pack.md, "Checks"). A fixture that only that
// pack's content makes meaningful lives there, so another pack (the neutral one included) never
// sees it.
//
//   dialect fixtures   src/spec/dialect/__fixtures__/        + pack/<id>/checks/fixtures/dialect/
//   kind corpus        scripts/fixtures/kind-baseline/corpus/ + pack/<id>/checks/fixtures/kind-baseline/corpus/
//
// A name lives in one place only: the same relative path in both is refused, so a pack never
// silently replaces a base fixture. `layered…()` returns one temporary folder holding both, laid
// out like the base folder (removed when the process exits), for readers that walk a folder.
// `ATLAS_PACK` (or `env`) chooses the pack, as the application resolves it.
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
import { fileURLToPath } from "node:url";
import { resolvePackId } from "../../../server/organization-pack.mjs";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

export const BASE_DIALECT_FIXTURES = join(
  repoRoot,
  "src/spec/dialect/__fixtures__",
);
export const BASE_KIND_CORPUS = join(
  repoRoot,
  "scripts/fixtures/kind-baseline/corpus",
);

/** The active pack's id (`env` chooses it, as server/organization-pack.mjs resolves it). */
export function activePackId({ root = repoRoot, env = process.env } = {}) {
  return resolvePackId({ root, env }).id;
}

/** `pack/<id>/checks/fixtures/<rel>` of the active pack, whether or not it exists. */
export function packFixturesPath(rel = "", { root = repoRoot, env } = {}) {
  return join(
    root,
    "pack",
    activePackId({ root, env }),
    "checks/fixtures",
    rel,
  );
}

const SETS = {
  dialect: { base: BASE_DIALECT_FIXTURES, pack: "dialect" },
  corpus: { base: BASE_KIND_CORPUS, pack: "kind-baseline/corpus" },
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
      throw new Error(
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
  throw new Error(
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
function layeredOf(set, options = {}) {
  const key = `${set}\u0000${activePackId(options)}`;
  if (layeredCache.has(key)) return layeredCache.get(key);
  const entries = entriesOf(set, options);
  const out = mkdtempSync(join(tmpdir(), `atlas-layered-${set}-`));
  process.once("exit", () => rmSync(out, { recursive: true, force: true }));
  for (const { rel, file } of entries) {
    mkdirSync(dirname(join(out, rel)), { recursive: true });
    cpSync(file, join(out, rel));
  }
  layeredCache.set(key, out);
  return out;
}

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

/**
 * The frozen kind-baseline catalog as one temporary JSON file: the base `catalog.json` entries
 * and the active pack's, sorted by name (what scripts/kind-baseline.mjs `frozenCatalog()` reads).
 */
export function layeredKindCatalog(options = {}) {
  const key = `catalog\u0000${activePackId(options)}`;
  if (layeredCache.has(key)) return layeredCache.get(key);
  const read = (file) =>
    existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const entries = [
    ...read(join(repoRoot, "scripts/fixtures/kind-baseline/catalog.json")),
    ...read(packFixturesPath("kind-baseline/catalog.json", options)),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const dir = mkdtempSync(join(tmpdir(), "atlas-layered-catalog-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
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

const FIXTURE_ROOTS = [
  "tests/fixtures/",
  "scripts/tests/fixtures/",
  "scripts/fixtures/",
];

/** `rel` below its fixtures root (`presentations/pilot-ai-analysis.md`), or a thrown error. */
function belowFixtureRoot(repoPath) {
  const path = repoPath.split("\\").join("/").replace(/^\.\//, "");
  const at = FIXTURE_ROOTS.find((prefix) => path.startsWith(prefix));
  if (!at)
    throw new Error(
      `${repoPath} is not below a fixtures folder (${FIXTURE_ROOTS.join(", ")})`,
    );
  return path.slice(at.length);
}

/** `[base, pack]` paths of the repository fixture `repoPath`, whether or not they exist. */
function fixtureCandidates(repoPath, options = {}) {
  const base = join(repoRoot, repoPath);
  const pack = packFixturesPath(belowFixtureRoot(repoPath), options);
  if (existsSync(base) && existsSync(pack))
    throw new Error(
      `${repoPath} is both a base fixture and a pack fixture (${relative(repoRoot, pack)}); keep it in one place`,
    );
  return [base, pack];
}

/** Whether the repository fixture `repoPath` exists in the base or in the active pack. */
export const hasTestFixture = (repoPath, options) =>
  fixtureCandidates(repoPath, options).some((file) => existsSync(file));

/**
 * The file of the repository fixture `repoPath` (`tests/fixtures/stories/reuse-host.md`): the
 * base file, else the active pack's copy; a thrown error naming both when neither exists.
 */
export function testFixturePath(repoPath, options) {
  const [base, pack] = fixtureCandidates(repoPath, options);
  if (existsSync(base)) return base;
  if (existsSync(pack)) return pack;
  throw new Error(
    `No fixture ${repoPath}: neither ${relative(repoRoot, base)} nor ${relative(repoRoot, pack)} (the active pack, ${activePackId(options)}, has none)`,
  );
}

/** The text of the repository fixture `repoPath`, base or pack. */
export const readTestFixtureSync = (repoPath, options) =>
  readFileSync(testFixturePath(repoPath, options), "utf8");

export const readTestFixture = (repoPath, options) =>
  readFile(testFixturePath(repoPath, options), "utf8");

/**
 * File names directly inside the repository fixture folder `repoDir` (`tests/fixtures/story-ops/`)
 * and its counterpart in the active pack, sorted; `{ name, file }` with `file` the absolute path.
 */
export function testFixtureEntries(repoDir, options = {}) {
  const dirs = [
    join(repoRoot, repoDir),
    packFixturesPath(belowFixtureRoot(repoDir.replace(/\/?$/, "/")), options),
  ];
  const out = new Map();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (out.has(entry.name))
        throw new Error(
          `${repoDir}${entry.name} is both a base fixture and a pack fixture; keep it in one place`,
        );
      out.set(entry.name, { name: entry.name, file: join(dir, entry.name) });
    }
  }
  return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** File names of `testFixtureEntries(repoDir)`. */
export const listTestFixtures = (repoDir, options) =>
  testFixtureEntries(repoDir, options).map((entry) => entry.name);
