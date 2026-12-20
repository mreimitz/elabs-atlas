// DG-597: two walk slices start their servers from one checkout, and each start rebuilds the
// private content engine. The rebuild used to delete the engine before building, so a server
// importing it in that window failed with ERR_MODULE_NOT_FOUND. The build now writes into a
// private folder and renames the result over the engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildManagedEngine } from "../build-managed-engine.mjs";

const OLD = "export const engine = 'old';\n";
const NEW = "export const engine = 'new';\n";

async function withEngineDir(run) {
  const dir = await mkdtemp(join(tmpdir(), "atlas-engine-build-"));
  try {
    await writeFile(join(dir, "content-engine.mjs"), OLD);
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Stands in for Vite: writes the engine where the config says, after a pause. */
function slowBuild({ fail = false } = {}) {
  const calls = [];
  const viteBuild = async (config) => {
    calls.push(config);
    await new Promise((done) => setTimeout(done, 60));
    if (fail) throw new Error("planted build failure");
    const out = config.build.outDir;
    await mkdir(out, { recursive: true });
    await writeFile(
      join(out, config.build.rollupOptions.output.entryFileNames),
      NEW,
    );
    return { output: [{ type: "chunk", fileName: "content-engine.mjs" }] };
  };
  return { viteBuild, calls };
}

test("a rebuild never leaves the engine missing while it runs", async () => {
  await withEngineDir(async (dir) => {
    const engine = join(dir, "content-engine.mjs");
    let missing = 0;
    let looks = 0;
    const watch = setInterval(() => {
      looks += 1;
      if (!existsSync(engine)) missing += 1;
    }, 1);
    const { viteBuild } = slowBuild();
    try {
      await buildManagedEngine({ outDir: dir, viteBuild });
    } finally {
      clearInterval(watch);
    }
    assert.ok(looks > 0, "the watcher looked at the engine during the build");
    assert.equal(missing, 0, "the engine was missing during the rebuild");
    assert.equal(readFileSync(engine, "utf8"), NEW);
  });
});

test("the build runs in a private folder beside the engine and leaves nothing behind", async () => {
  await withEngineDir(async (dir) => {
    const { viteBuild, calls } = slowBuild();
    const result = await buildManagedEngine({ outDir: dir, viteBuild });
    assert.equal(calls.length, 1);
    const staging = calls[0].build.outDir;
    assert.notEqual(
      staging,
      dir,
      "the build writes beside the engine, not over it",
    );
    assert.ok(
      staging.startsWith(dir),
      "the private folder sits in the output folder",
    );
    assert.equal(calls[0].build.emptyOutDir, false);
    assert.deepEqual(readdirSync(dir), ["content-engine.mjs"]);
    assert.deepEqual(result.output[0].fileName, "content-engine.mjs");
  });
});

test("a failed rebuild removes the old engine and its private folder", async () => {
  await withEngineDir(async (dir) => {
    const { viteBuild } = slowBuild({ fail: true });
    await assert.rejects(
      buildManagedEngine({ outDir: dir, viteBuild }),
      /planted build failure/,
    );
    assert.deepEqual(
      readdirSync(dir),
      [],
      "no stale engine and no private folder stay",
    );
  });
});

// Review note 3: two slices rebuild at once; the second fails after the first renamed its new
// engine in. The failed build must leave that engine alone, and remove only the one it found.
test("a failed rebuild keeps an engine another build renamed in meanwhile", async () => {
  for (const before of ["old engine", "no engine"]) {
    await withEngineDir(async (dir) => {
      const engine = join(dir, "content-engine.mjs");
      if (before === "no engine") await rm(engine);
      const viteBuild = async () => {
        const other = join(dir, "other-build.mjs");
        await writeFile(other, NEW);
        await rename(other, engine);
        throw new Error("planted build failure");
      };
      await assert.rejects(
        buildManagedEngine({ outDir: dir, viteBuild }),
        /planted build failure/,
      );
      assert.equal(
        existsSync(engine) ? readFileSync(engine, "utf8") : "missing",
        NEW,
        `${before} at start: the other build's engine stays`,
      );
    });
  }
});
