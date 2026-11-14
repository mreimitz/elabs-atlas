import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import {
  runtimeImportGraph,
  stageIllustrationRuntime,
} from "../build-managed.mjs";
import { assertIllustrationRuntimeTree } from "../managed-illustration-runtime-allowlist.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
test("image source allowlist accepts only the exact native illustration closure", async () => {
  const out = fs.mkdtempSync(join(tmpdir(), "atlas-illustration-smoke-"));
  try {
    const expected = (
      await runtimeImportGraph(root, ["src/illustration/authoring/index.mjs"])
    ).files;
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
      "assertIllustrationRuntimeTree(fs, assert, '/app', JSON.parse(process.env.SMOKE_ILLUSTRATION_FILES))",
    ),
  );
  for (const name of [
    "SMOKE_DEVELOPMENT_ONLY_MODULES",
    "SMOKE_BACKUP_ONLY_MODULES",
    "SMOKE_STARTER_CONTENT",
    "SMOKE_RUNTIME_DEPENDENCIES",
  ])
    assert.ok(source.includes(name));
});
