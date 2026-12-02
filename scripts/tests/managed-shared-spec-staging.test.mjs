/**
 * DG-295: the runtime image stages a pure `src/spec/` module the managed server imports
 * (SHARED_SPEC_RUNTIME), only when a staged module imports it, and refuses one that imports
 * anything but another shared module or (DG-335) a runtime dependency package. The real import
 * graph's allowlist is checked by managed-packaging.test.mjs.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ILLUSTRATION_RUNTIME_ENTRIES,
  RUNTIME_DEPENDENCIES,
  SHARED_SPEC_RUNTIME,
  importSpecifiers,
  runtimeImportGraph,
  runtimeServerModules,
  stageSharedSpecRuntime,
} from "../build-managed.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

async function tree(t, files) {
  const base = await mkdtemp(join(tmpdir(), "atlas-shared-spec-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(base, file)), { recursive: true });
    await writeFile(join(base, file), text);
  }
  return base;
}

const SPEC = "src/spec/story-reachability.mjs";
const IMPORTER = `import { routeStops } from "../../src/spec/story-reachability.mjs";\nexport const r = routeStops;\n`;

test("the reachability module is a shared runtime module", () => {
  assert.ok(SHARED_SPEC_RUNTIME.includes(SPEC));
});

test("a shared spec module is staged when a staged server module imports it", async (t) => {
  const source = await tree(t, {
    [SPEC]: "export const routeStops = () => [];\n",
  });
  const output = await tree(t, {
    "server/managed/story-readiness.mjs": IMPORTER,
    "server/managed/other.mjs": "export const o = 1;\n",
  });
  const staged = await stageSharedSpecRuntime({
    from: source,
    outDir: output,
    modules: ["server/managed/story-readiness.mjs", "server/managed/other.mjs"],
  });
  assert.deepEqual(staged, [SPEC]);
  assert.equal(
    await readFile(join(output, SPEC), "utf8"),
    "export const routeStops = () => [];\n",
  );
});

test("nothing is staged when no server module imports it", async (t) => {
  const source = await tree(t, { [SPEC]: "export const x = 1;\n" });
  const output = await tree(t, {
    "server/managed/other.mjs": "export const o = 1;\n",
  });
  const staged = await stageSharedSpecRuntime({
    from: source,
    outDir: output,
    modules: ["server/managed/other.mjs"],
  });
  assert.deepEqual(staged, []);
  assert.equal(existsSync(join(output, SPEC)), false);
});

test("a shared spec module that imports anything is refused", async (t) => {
  const source = await tree(t, {
    [SPEC]:
      'import { readFile } from "node:fs/promises";\nexport const x = readFile;\n',
  });
  const output = await tree(t, {
    "server/managed/story-readiness.mjs": IMPORTER,
  });
  await assert.rejects(
    stageSharedSpecRuntime({
      from: source,
      outDir: output,
      modules: ["server/managed/story-readiness.mjs"],
    }),
    /imports a module/,
  );
});

test("a shared spec module may import other shared spec modules, which are staged too", async (t) => {
  const RESOLUTION = "src/spec/theme-resolution.mjs";
  const SEMVER = "src/spec/semver.mjs";
  const TABLE = "src/themes/extension-defaults.mjs";
  assert.ok(SHARED_SPEC_RUNTIME.includes(RESOLUTION));
  const source = await tree(t, {
    [RESOLUTION]: `import table from "../themes/extension-defaults.mjs";\nimport { compareVersions } from "./semver.mjs";\nexport const r = [table, compareVersions];\n`,
    [SEMVER]: "export const compareVersions = () => 0;\n",
    [TABLE]: "export default {};\n",
  });
  const output = await tree(t, {
    "server/managed/design-resolution.mjs": `import { r } from "../../src/spec/theme-resolution.mjs";\nexport const d = r;\n`,
  });
  const staged = await stageSharedSpecRuntime({
    from: source,
    outDir: output,
    modules: ["server/managed/design-resolution.mjs"],
  });
  assert.deepEqual(staged, [RESOLUTION, SEMVER, TABLE].sort());
  for (const file of staged) assert.ok(existsSync(join(output, file)), file);
});

test("a shared spec module that imports a file outside the shared list is refused", async (t) => {
  const source = await tree(t, {
    [SPEC]:
      'import { x } from "./not-shared.mjs";\nexport const routeStops = x;\n',
    "src/spec/not-shared.mjs": "export const x = 1;\n",
  });
  const output = await tree(t, {
    "server/managed/story-readiness.mjs": IMPORTER,
  });
  await assert.rejects(
    stageSharedSpecRuntime({
      from: source,
      outDir: output,
      modules: ["server/managed/story-readiness.mjs"],
    }),
    /imports a module/,
  );
  assert.equal(existsSync(join(output, "src/spec/not-shared.mjs")), false);
});

// DG-335: the hosted MCP design facade shares the Artwork editor's splice, which imports yaml.
const ARTWORK_SPLICE = "src/spec/artwork-splice.mjs";
const DESIGN_SPLICE = "src/spec/design-splice.mjs";

test("the Artwork splice and the design splice it imports are shared runtime modules", () => {
  assert.ok(SHARED_SPEC_RUNTIME.includes(ARTWORK_SPLICE));
  assert.ok(SHARED_SPEC_RUNTIME.includes(DESIGN_SPLICE));
  assert.ok(RUNTIME_DEPENDENCIES.includes("yaml"));
});

test("a shared spec module that imports a runtime dependency package is staged", async (t) => {
  const source = await tree(t, {
    [ARTWORK_SPLICE]: `import { parseDocument } from "yaml";\nimport { readAt } from "./design-splice.mjs";\nexport const splice = [parseDocument, readAt];\n`,
    [DESIGN_SPLICE]: `import { isMap, parse } from "yaml";\nexport const readAt = [isMap, parse];\n`,
  });
  const output = await tree(t, {
    "server/managed/mcp/design-area-tools.mjs": `import { splice } from "../../../src/spec/artwork-splice.mjs";\nexport const d = splice;\n`,
  });
  const staged = await stageSharedSpecRuntime({
    from: source,
    outDir: output,
    modules: ["server/managed/mcp/design-area-tools.mjs"],
  });
  assert.deepEqual(staged, [ARTWORK_SPLICE, DESIGN_SPLICE].sort());
  for (const file of staged)
    assert.equal(
      await readFile(join(output, file), "utf8"),
      await readFile(join(source, file), "utf8"),
      file,
    );
});

for (const [kind, specifier] of [
  ["a package outside the runtime dependencies", "react"],
  ["a runtime dependency's look-alike package", "yaml-extra"],
  ["a bare node built-in", "fs"],
  ["a node: built-in", "node:path"],
  ["a scoped package named like a runtime dependency", "@scope/yaml"],
  [
    "a deep import of a package outside the runtime dependencies",
    "react/jsx-runtime",
  ],
  [
    "a server module by a relative path out of src/",
    "../../server/managed/x.mjs",
  ],
])
  test(`a shared spec module that imports ${kind} is still refused`, async (t) => {
    const source = await tree(t, {
      [SPEC]: `import x from "${specifier}";\nexport const routeStops = x;\n`,
    });
    const output = await tree(t, {
      "server/managed/story-readiness.mjs": IMPORTER,
    });
    await assert.rejects(
      stageSharedSpecRuntime({
        from: source,
        outDir: output,
        modules: ["server/managed/story-readiness.mjs"],
      }),
      /imports a module/,
    );
    assert.equal(existsSync(join(output, SPEC)), false);
  });

/**
 * DG-476: the runtime image holds of `src/` only the shared modules and the illustration
 * toolkit's closure, so every `src/` file a staged server module imports must be one of them; a
 * pattern allowlist alone let a new import through to fail only in the image build ("Managed
 * runtime import is missing").
 */
test("every src/ file a staged server module imports is staged into the runtime", async () => {
  const toolkit = new Set(
    (await runtimeImportGraph(ROOT, [...ILLUSTRATION_RUNTIME_ENTRIES])).files,
  );
  const unstaged = [];
  for (const module of await runtimeServerModules(ROOT))
    for (const specifier of importSpecifiers(
      await readFile(join(ROOT, module), "utf8"),
    )) {
      if (!specifier.startsWith(".")) continue;
      const file = relative(ROOT, resolve(ROOT, dirname(module), specifier));
      if (!file.startsWith("src/")) continue;
      if (!SHARED_SPEC_RUNTIME.includes(file) && !toolkit.has(file))
        unstaged.push(`${module} -> ${file}`);
    }
  assert.deepEqual(unstaged, []);
});
