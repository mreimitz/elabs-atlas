/**
 * DG-295: the runtime image stages a pure `src/spec/` module the managed server imports
 * (SHARED_SPEC_RUNTIME), only when a staged module imports it, and refuses one that imports
 * anything itself. The real import graph's allowlist is checked by managed-packaging.test.mjs.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  SHARED_SPEC_RUNTIME,
  stageSharedSpecRuntime,
} from "../build-managed.mjs";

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
