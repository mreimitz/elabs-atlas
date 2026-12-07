import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import {
  ILLUSTRATION_RUNTIME_ENTRIES,
  runtimeImportGraph,
  runtimeServerModules,
  sharedSpecRuntimeFiles,
  stageIllustrationRuntime,
  stageSharedSpecRuntime,
} from "../build-managed.mjs";
import { assertIllustrationRuntimeTree } from "../managed-illustration-runtime-allowlist.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
test("image source allowlist accepts only the exact native illustration closure", async () => {
  const out = fs.mkdtempSync(join(tmpdir(), "atlas-illustration-smoke-"));
  try {
    // DG-472: the closure of both runtime entries, the recipe toolkit and the figure build.
    const expected = (
      await runtimeImportGraph(root, [...ILLUSTRATION_RUNTIME_ENTRIES])
    ).files;
    assert.ok(expected.includes("src/illustration/figure/build.mjs"));
    await stageIllustrationRuntime({ from: root, outDir: out });
    const check = () =>
      assertIllustrationRuntimeTree(fs, assert, out, expected);
    check();
    // Exercise the same serialized helper used by the Docker smoke, without Docker.
    runInNewContext(
      `(${assertIllustrationRuntimeTree.toString()})(fs, assert, root, expected)`,
      { fs, assert, root: out, expected },
    );
    for (const extra of [
      "src/private.mjs",
      "src/illustration/authoring/samples.mjs",
      "src/illustration/kit/unreachable.mjs",
      "src/illustration/authoring/.env",
      "src/illustration/figure/unreachable.mjs",
    ]) {
      fs.writeFileSync(join(out, extra), "");
      assert.throws(check, /outside native runtime closure/);
      fs.unlinkSync(join(out, extra));
    }
    fs.mkdirSync(join(out, "src/spec"));
    assert.throws(check, /unexpected source directory/);
    fs.rmdirSync(join(out, "src/spec"));
    const file = join(out, expected[0]),
      bytes = fs.readFileSync(file);
    fs.unlinkSync(file);
    assert.throws(check);
    fs.symlinkSync(join(root, expected[0]), file);
    assert.throws(check, /symlinks must not ship/);
    fs.unlinkSync(file);
    fs.writeFileSync(file, bytes);
    check();
    assert.throws(() =>
      assertIllustrationRuntimeTree(fs, assert, out, [
        ...expected,
        "src/spec/private.mjs",
      ]),
    );
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
// DG-447: the image's src/ holds the shared spec modules the build stages for the managed server
// as well; the smoke's check read only the illustration graph and refused src/spec.
test("image source check accepts the staged shared spec modules and nothing else", async () => {
  const out = fs.mkdtempSync(join(tmpdir(), "atlas-shared-spec-smoke-"));
  try {
    const illustration = await stageIllustrationRuntime({
      from: root,
      outDir: out,
    });
    // As the build stages them: the runtime server modules, then the shared modules they import.
    const modules = await runtimeServerModules(root);
    for (const module of modules) {
      fs.mkdirSync(dirname(join(out, module)), { recursive: true });
      fs.copyFileSync(join(root, module), join(out, module));
    }
    const staged = await stageSharedSpecRuntime({
      from: root,
      outDir: out,
      modules,
    });
    fs.rmSync(join(out, "server"), { recursive: true });
    // The smoke's expected set, read from the repository: exactly what the build staged.
    const shared = [
      ...(await sharedSpecRuntimeFiles({ from: root, modules })).keys(),
    ];
    assert.deepEqual(shared, staged);
    assert.ok(shared.some((file) => file.startsWith("src/spec/")));
    assert.ok(shared.some((file) => file.startsWith("src/themes/")));
    const check = () =>
      assertIllustrationRuntimeTree(fs, assert, out, illustration, shared);
    check();
    // The serialized helper the Docker smoke runs.
    runInNewContext(
      `(${assertIllustrationRuntimeTree.toString()})(fs, assert, root, illustration, shared)`,
      { fs, assert, root: out, illustration, shared },
    );
    // Without the shared set the tree is refused, as the smoke refused it. DG-476: the walk
    // reaches the shared figure display grammar (in src/illustration/, before src/spec/) first.
    assert.throws(
      () => assertIllustrationRuntimeTree(fs, assert, out, illustration),
      /src\/(?:chart|spec): unexpected source directory|src\/illustration\/figure\/display\.mjs: outside native runtime closure/,
    );
    // Anything else under src/ is still refused.
    for (const extra of [
      "src/spec/private.mjs",
      "src/themes/unstaged.mjs",
      "src/private.mjs",
    ]) {
      fs.writeFileSync(join(out, extra), "");
      assert.throws(check, /outside native runtime closure/);
      fs.unlinkSync(join(out, extra));
    }
    for (const directory of ["src/server", "src/spec/nested", "src/state"]) {
      fs.mkdirSync(join(out, directory));
      assert.throws(check, /unexpected source directory/);
      fs.rmdirSync(join(out, directory));
    }
    // A staged shared module that is missing fails, and the shared set names only spec,
    // theme or toolkit modules.
    const missing = join(out, shared[0]),
      bytes = fs.readFileSync(missing);
    fs.unlinkSync(missing);
    assert.throws(check);
    fs.writeFileSync(missing, bytes);
    check();
    for (const odd of [
      "src/state/store.mjs",
      "server/managed/app.mjs",
      "src/illustration/authoring/extra/deep.mjs",
      "src/spec/../state/store.mjs",
    ])
      assert.throws(() =>
        assertIllustrationRuntimeTree(fs, assert, out, illustration, [
          ...shared,
          odd,
        ]),
      );
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
test("image smoke embeds exact source check and retains other root exclusions", () => {
  const source = fs.readFileSync(
    join(root, "scripts/smoke-managed-image.mjs"),
    "utf8",
  );
  assert.ok(
    source.includes(
      "['.managed', 'dist', 'node_modules', 'schema', 'server', 'src', 'starter-content']",
    ),
  );
  assert.ok(source.includes("${assertIllustrationRuntimeTree.toString()}"));
  assert.ok(
    source.includes(
      "assertIllustrationRuntimeTree(fs, assert, '/app', JSON.parse(process.env.SMOKE_ILLUSTRATION_FILES), JSON.parse(process.env.SMOKE_SHARED_SPEC_FILES))",
    ),
  );
  for (const name of [
    "SMOKE_DEVELOPMENT_ONLY_MODULES",
    "SMOKE_BACKUP_ONLY_MODULES",
    "SMOKE_STARTER_CONTENT",
    "SMOKE_RUNTIME_DEPENDENCIES",
    // DG-399: the nested second versions the image may carry.
    "SMOKE_RUNTIME_NESTED_PACKAGES",
    // DG-397 B2: the browser-only packages the image never carries.
    "SMOKE_RUNTIME_BROWSER_ONLY_PACKAGES",
    "SMOKE_SHARED_SPEC_FILES",
  ])
    assert.ok(source.includes(name));
  // DG-447: the expected starter content names the generated designs as the build stages them
  // (DG-323), as the starter-project test does.
  assert.ok(
    source.includes("...(await starterDesignContent(repoRoot)).keys(),"),
    "the image smoke expects the generated designs in starter-content/",
  );
});
