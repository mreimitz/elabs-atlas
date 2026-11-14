/**
 * DG-348: plain Node (the staged managed runtime, the staged operations tree, `pnpm dev` and the
 * unit tests) reads the organization pack's design pieces from the content engine, or outside
 * production from the repository's pack/ (server/managed/release-design-files.mjs). No module
 * hook and no staging rewrite is involved.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { runnerImport } from "vite";

import {
  OPS_DEPENDENCIES,
  OPS_SCRIPTS,
  RUNTIME_DEPENDENCIES,
  stageManagedOps,
  stageManagedRuntime,
} from "../build-managed.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import {
  packDesignFiles,
  packLogoSlugs,
  releaseDesignFilesSource,
} from "../../server/organization-pack-decorations.mjs";
import { loadReleaseDesignFiles } from "../../server/managed/release-design-files.mjs";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
const BASE_SLUGS = [
  "streak-light",
  "streak-left",
  "streak-on-dark",
  "data-lines",
  "data-lines-left",
  "data-lines-on-dark",
  "swoosh",
  "swoosh-wide",
  "wash-corner",
];
// DG-357: the neutral pack's own pieces, the artwork of its story design, in its catalog order.
const NEUTRAL_SLUGS = [
  "deck-cover-arcs",
  "deck-cover-tiles",
  "deck-section-bars",
  "deck-section-ring",
  "deck-agenda-band",
  "deck-corner-ticks",
  "deck-appendix-lines",
];
// The default pack of this repository (the single non-neutral pack) and its pieces.
const defaultPack = loadOrganizationPack({ root, env: {} });
const PACK_SLUGS = Object.keys(packDesignFiles(defaultPack));
const NEUTRAL = loadOrganizationPack({ root, env: { ATLAS_PACK: "neutral" } });
/**
 * The release's slugs with a pack's: the base slugs in order, then the pack's new ones in pack
 * order; a pack slug that overrides a base slug keeps the base position (DG-357).
 */
const releaseSlugs = (packSlugs) => [...new Set([...BASE_SLUGS, ...packSlugs])];
// Skips the unit-test loader's module, as plain Node does (an unsupported scheme).
const NO_TEST_MODULE = "virtual:atlas-pack/none";

/** An environment for a child process: no test loader, no pack choice, no test-runner context. */
function plainEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const name of ["NODE_OPTIONS", "NODE_TEST_CONTEXT"]) delete env[name];
  if (!("ATLAS_PACK" in extra)) delete env.ATLAS_PACK;
  if (!("NODE_ENV" in extra)) delete env.NODE_ENV;
  return env;
}

/** The slugs of `DESIGN_FILES` as a plain Node process sees them, importing `module`. */
async function childSlugs(module, env, cwd = root) {
  const { stdout } = await run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const m = await import(${JSON.stringify(pathToFileURL(module).href)});` +
        "process.stdout.write(JSON.stringify(Object.keys(m.DESIGN_FILES)));",
    ],
    { cwd, env },
  );
  return JSON.parse(stdout);
}

async function writeTree(base, files) {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(base, file)), { recursive: true });
    await writeFile(join(base, file), text);
  }
}
const pkg = (name) => JSON.stringify({ name, version: "1.0.0" });
const readSource = (file) => readFile(join(root, file), "utf8");
/** Every file of the repository's neutral pack, by repository path (all text). */
async function neutralPackFiles() {
  const files = {};
  for (const entry of await readdir(join(root, "pack/neutral"), {
    recursive: true,
    withFileTypes: true,
  }))
    if (entry.isFile()) {
      const path = join(entry.parentPath, entry.name).slice(root.length);
      files[path] = await readSource(path);
    }
  return files;
}

test("the neutral pack adds its story design's pieces and no logo; the default pack is the one other pack, or the neutral one when there is none", async () => {
  assert.deepEqual(Object.keys(packDesignFiles(NEUTRAL)), NEUTRAL_SLUGS);
  assert.deepEqual(packLogoSlugs(NEUTRAL), {});
  // How many pieces the default pack adds is that pack's own check (pack/<id>/checks/).
  const others = (await readdir(join(root, "pack"), { withFileTypes: true }))
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name !== "neutral" &&
        existsSync(join(root, "pack", entry.name, "pack.json")),
    )
    .map((entry) => entry.name);
  if (others.length <= 1) assert.equal(defaultPack.id, others[0] ?? "neutral");
});

/**
 * The pack a plain Node process with no pack choice reads its pieces from: the built content
 * engine's (`node scripts/build-managed-engine.mjs`, under whatever ATLAS_PACK it ran with), or
 * without an engine the repository's default pack.
 */
async function enginePackId() {
  const { stdout } = await run(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `try { const m = await import(${JSON.stringify(pathToFileURL(join(root, ".managed/content-engine.mjs")).href)});` +
        " process.stdout.write(JSON.stringify(m.PACK_DESIGN_PACK_ID)); }" +
        ' catch (error) { if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error; process.stdout.write("null"); }',
    ],
    { cwd: root, env: plainEnv() },
  );
  return JSON.parse(stdout) ?? defaultPack.id;
}

test("a plain node --test child without the test loader sees the engine's pack (the default one when no engine is built), the default pack's pieces when it names it, and the base with the neutral pack's own under ATLAS_PACK=neutral", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-design-plain-"));
  try {
    const file = join(dir, "slugs.test.mjs");
    await writeFile(
      file,
      [
        'import test from "node:test";',
        'import { writeFileSync } from "node:fs";',
        `import { DESIGN_FILES } from ${JSON.stringify(pathToFileURL(join(root, "server/managed/design-files.mjs")).href)};`,
        'test("slugs", () => writeFileSync(process.env.SLUGS_OUT, JSON.stringify(Object.keys(DESIGN_FILES))));',
        "",
      ].join("\n"),
    );
    const slugs = async (extra) => {
      const out = join(dir, `out-${extra.ATLAS_PACK ?? "default"}.json`);
      await run(process.execPath, ["--test", file], {
        cwd: root,
        env: plainEnv({ ...extra, SLUGS_OUT: out }),
      });
      return JSON.parse(await readFile(out, "utf8"));
    };
    // No choice: the engine's pack. A neutral run builds a neutral engine; the default build's
    // engine is the default pack's.
    const engine = await enginePackId();
    const byDefault = await slugs({});
    assert.deepEqual(
      byDefault,
      releaseSlugs(
        Object.keys(
          packDesignFiles(
            loadOrganizationPack({ root, env: { ATLAS_PACK: engine } }),
          ),
        ),
      ),
    );
    if (engine === defaultPack.id)
      assert.equal(byDefault.length, releaseSlugs(PACK_SLUGS).length);
    // Naming the default pack reads its pieces whichever pack the engine was built with.
    const named = await slugs({ ATLAS_PACK: defaultPack.id });
    assert.equal(named.length, releaseSlugs(PACK_SLUGS).length);
    assert.deepEqual(named, releaseSlugs(PACK_SLUGS));
    assert.deepEqual(await slugs({ ATLAS_PACK: "neutral" }), [
      ...BASE_SLUGS,
      ...NEUTRAL_SLUGS,
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("under the unit-test loader the list comes from its module, the active pack's, without the engine", async () => {
  const fromLoader = await loadReleaseDesignFiles({
    engineUrl: pathToFileURL(join(tmpdir(), "atlas-no-engine.mjs")),
    env: { NODE_ENV: "production" },
  });
  assert.equal(fromLoader.packId, loadOrganizationPack({ root }).id);
  assert.deepEqual(
    fromLoader.files,
    packDesignFiles(loadOrganizationPack({ root })),
  );
});

test("a Vite runner without the plugin reads the repository's active pack, never the engine", async () => {
  // The bundled engine's layout worker breaks beside a browser-like `window` (as UI tests set
  // one): a runner that loaded the engine would throw here.
  const hadWindow = "window" in globalThis;
  const saved = globalThis.window;
  globalThis.window = {};
  try {
    const { module } = await runnerImport(
      join(root, "server/managed/design-files.mjs"),
      { root, configFile: false, logLevel: "silent" },
    );
    // The active pack (ATLAS_PACK, else the default one), whatever pack the engine was built with.
    assert.deepEqual(
      Object.keys(module.DESIGN_FILES),
      releaseSlugs(
        Object.keys(packDesignFiles(loadOrganizationPack({ root }))),
      ),
    );
  } finally {
    if (hadWindow) globalThis.window = saved;
    else delete globalThis.window;
  }
});

test("the loader reads the engine, refuses a stale or missing one in production, and follows ATLAS_PACK outside production", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-design-engine-"));
  try {
    const engine = join(dir, "engine.mjs");
    await writeFile(engine, releaseDesignFilesSource(defaultPack));
    const engineUrl = pathToFileURL(engine);
    const fromEngine = await loadReleaseDesignFiles({
      designModule: NO_TEST_MODULE,
      engineUrl,
      env: { NODE_ENV: "production" },
    });
    assert.deepEqual(Object.keys(fromEngine.files), PACK_SLUGS);
    assert.equal(fromEngine.packId, defaultPack.id);
    // Production keeps the engine's pack whatever ATLAS_PACK says; elsewhere a run that
    // names another pack reads that pack from the repository.
    assert.deepEqual(
      Object.keys(
        (
          await loadReleaseDesignFiles({
            designModule: NO_TEST_MODULE,
            engineUrl,
            env: { NODE_ENV: "production", ATLAS_PACK: "neutral" },
          })
        ).files,
      ),
      PACK_SLUGS,
    );
    const neutral = await loadReleaseDesignFiles({
      designModule: NO_TEST_MODULE,
      engineUrl,
      env: { ATLAS_PACK: "neutral" },
    });
    assert.deepEqual(neutral, {
      files: Object.fromEntries(NEUTRAL_SLUGS.map((slug) => [slug, "svg"])),
      logo: {},
      packId: "neutral",
    });

    const missing = pathToFileURL(join(dir, "missing.mjs"));
    await assert.rejects(
      loadReleaseDesignFiles({
        designModule: NO_TEST_MODULE,
        engineUrl: missing,
        env: { NODE_ENV: "production" },
      }),
      /content engine missing/,
    );
    const fallback = await loadReleaseDesignFiles({
      designModule: NO_TEST_MODULE,
      engineUrl: missing,
      env: {},
    });
    assert.deepEqual(Object.keys(fallback.files), PACK_SLUGS);
    assert.deepEqual(fallback.logo, packLogoSlugs(defaultPack));

    const stale = join(dir, "stale.mjs");
    await writeFile(stale, "export const DESIGN_CATALOG_TEXT = '';\n");
    await assert.rejects(
      loadReleaseDesignFiles({
        designModule: NO_TEST_MODULE,
        engineUrl: pathToFileURL(stale),
        env: {},
      }),
      /rebuild with `node scripts\/build-managed-engine\.mjs`/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the staged runtime and operations trees read the default pack's pieces from the engine, with no pack/ and no build-time module", async () => {
  const dirs = [];
  const temp = async (name) => {
    const dir = await mkdtemp(join(tmpdir(), name));
    dirs.push(dir);
    return dir;
  };
  try {
    // The engine as the atlasPack() plugin builds it for the default pack: its generated
    // release design list (scripts/build-managed-engine.mjs bundles exactly that module).
    const engine = releaseDesignFilesSource(defaultPack);
    const designModules = {
      "server/managed/design-files.mjs": await readSource(
        "server/managed/design-files.mjs",
      ),
      "server/managed/release-design-files.mjs": await readSource(
        "server/managed/release-design-files.mjs",
      ),
    };
    const shared = {
      "dist/.atlas-managed-build.json": '{"version":1,"mode":"managed"}\n',
      "dist/index.html": '<div id="root"></div>',
      ".managed/content-engine.mjs": engine,
      "schema/managed-api.v1.json": "{}",
      ...designModules,
    };

    const runtimeSource = await temp("atlas-design-runtime-source-");
    const runtime = await temp("atlas-design-runtime-output-");
    await writeTree(runtimeSource, {
      ...shared,
      "package.json": JSON.stringify({
        dependencies: Object.fromEntries(
          RUNTIME_DEPENDENCIES.map((name) => [name, "1.0.0"]),
        ),
      }),
      "schema/arch-diagram.v1.schema.json": "{}",
      "server/authoring-guidance.mjs":
        "export const AUTHORING_RULES = 'test';\n",
      "server/catalog-core.mjs": "export const c = 1;\n",
      "server/catalog-hierarchy.mjs": "export const h = 1;\n",
      "server/compose-edits.mjs": "export const e = 1;\n",
      "server/tables-and-keys-erd.mjs": "export const q = 1;\n",
      "server/managed/catalog-curation-baseline.json": "{}",
      "server/managed/start.mjs": 'import "./design-files.mjs";\n',
      "server/managed/migrations/001-foundation.sql": "select 1;\n",
      "src/settings/atlas-project/project.yaml": "name: Atlas\nslug: atlas\n",
      "src/settings/atlas-project/about.md": "About\n",
      "src/settings/release-notes.ts":
        'export const RELEASE_NOTES = [{ version: "1.0.0", date: "2026-01-02", title: "First", changes: [{ type: "new", text: "A thing" }] }];\n',
      "src/settings/release-notes-document.ts": await readSource(
        "src/settings/release-notes-document.ts",
      ),
      "src/settings/release-timeline-labels.ts": await readSource(
        "src/settings/release-timeline-labels.ts",
      ),
      // The neutral pack as the repository has it (its theme and brand files too, DG-346); it
      // names no starter products, so the staging reads no release catalog entry.
      ...(await neutralPackFiles()),
      ...Object.fromEntries(
        RUNTIME_DEPENDENCIES.map((name) => [
          `node_modules/${name}/package.json`,
          pkg(name),
        ]),
      ),
    });
    await stageManagedRuntime({ outDir: runtime, from: runtimeSource });

    const opsSource = await temp("atlas-design-ops-source-");
    const ops = await temp("atlas-design-ops-output-");
    await writeTree(opsSource, {
      ...shared,
      "package.json": JSON.stringify({
        dependencies: Object.fromEntries(
          OPS_DEPENDENCIES.map((name) => [name, "1.0.0"]),
        ),
      }),
      ...Object.fromEntries(
        OPS_SCRIPTS.map((file) => [
          file,
          'import "../server/managed/design-files.mjs";\n',
        ]),
      ),
      "server/managed/migrations/001-foundation.sql": "select 1;\n",
      "infra/azure/sql/10-database-and-schema.sql": "select 10;\n",
      ...Object.fromEntries(
        OPS_DEPENDENCIES.map((name) => [
          `node_modules/${name}/package.json`,
          pkg(name),
        ]),
      ),
    });
    await stageManagedOps({ outDir: ops, from: opsSource });

    for (const tree of [runtime, ops]) {
      const files = await readdir(tree, { recursive: true });
      assert.ok(files.includes(join(".managed", "content-engine.mjs")));
      assert.ok(
        files.includes(join("server", "managed", "release-design-files.mjs")),
      );
      assert.equal(
        files.some(
          (file) =>
            file.startsWith("pack/") || file.includes("organization-pack"),
        ),
        false,
      );
      const slugs = await childSlugs(
        join(tree, "server/managed/design-files.mjs"),
        plainEnv({ NODE_ENV: "production" }),
        tree,
      );
      assert.equal(slugs.length, releaseSlugs(PACK_SLUGS).length);
      assert.deepEqual(slugs, releaseSlugs(PACK_SLUGS));
    }
  } finally {
    for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  }
});
