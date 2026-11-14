import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { assertIllustrationRuntimeTree } from "../managed-illustration-runtime-allowlist.mjs";

// Execute the actual generic scan, after the actual exact source-tree check.
// This catches contradictory filters without starting Docker or importing the smoke runner.
const source = fs.readFileSync(
  new URL("../smoke-managed-image.mjs", import.meta.url),
  "utf8",
);
const template = source.split("const allowlistScript = `")[1].split("`;\n")[0];
const script = runInNewContext("`" + template + "`", {
  assertIllustrationRuntimeTree,
});
const scan = script.slice(
  script.indexOf("let files = 0;"),
  script.indexOf("console.log(JSON.stringify({ files"),
);

test("full image privacy scan agrees with exact native closure and rejects other sources", () => {
  const out = fs.mkdtempSync(
    join(fs.realpathSync(tmpdir()), "atlas-image-scan-"),
  );
  const expected = ["src/illustration/authoring/index.mjs"];
  const native = join(out, expected[0]);
  fs.mkdirSync(join(out, "src/illustration/authoring"), { recursive: true });
  fs.writeFileSync(native, "export {};\n");
  const mapped = (path) => join(out, path.slice("/app".length));
  const imageFs = {
    readdirSync: (path, options) => fs.readdirSync(mapped(path), options),
    readFileSync: (path, options) => fs.readFileSync(mapped(path), options),
  };
  const check = () => {
    assertIllustrationRuntimeTree(fs, assert, out, expected);
    runInNewContext(scan, { fs: imageFs, assert });
  };
  try {
    check();
    for (const extra of [
      "src/private.mjs",
      "src/illustration/authoring/unreviewed.mjs",
      "src/illustration/authoring/src/private.mjs",
      "server/src/private.mjs",
      "dist/src/private.mjs",
      "dist/docs/private.md",
      "dist/tests/private.mjs",
      "dist/workspace/private.yaml",
      "dist/.env",
      "dist/credentials.json",
      "dist/private.ts",
      "dist/private.test.mjs",
    ]) {
      const path = join(out, extra);
      fs.mkdirSync(join(out, extra.split("/").slice(0, -1).join("/")), {
        recursive: true,
      });
      fs.writeFileSync(path, "private");
      assert.throws(check, undefined, extra);
      fs.unlinkSync(path);
      // Remove only this test's now-empty parent directories.
      let parent = join(path, "..");
      while (parent !== out && fs.readdirSync(parent).length === 0) {
        fs.rmdirSync(parent);
        parent = join(parent, "..");
      }
    }
    for (const text of ["ATLAS_DEV_IDENTITY", "title: Lakehouse on AWS"]) {
      fs.writeFileSync(native, text);
      assert.throws(check);
    }
    fs.writeFileSync(native, "export {};\n");
    check();
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
