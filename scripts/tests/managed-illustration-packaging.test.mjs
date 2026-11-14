import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, cp, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  runtimeImportGraph,
  stageIllustrationRuntime,
} from "../build-managed.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
test("staged illustration service starts its self-URL worker using only packaged native toolkit", async () => {
  const out = await mkdtemp(join(tmpdir(), "atlas-illustration-runtime-"));
  try {
    const toolkit = await stageIllustrationRuntime({ from: root, outDir: out });
    assert.ok(toolkit.includes("src/illustration/authoring/index.mjs"));
    assert.ok(toolkit.includes("src/illustration/kit/scene.mjs"));
    assert.ok(!toolkit.some((p) => /samples|fixtures|test/.test(p)));
    const service = "server/managed/illustration-build-services.mjs";
    const source = await runtimeImportGraph(root, [service]);
    for (const file of source.files.filter((f) => !f.startsWith("src/"))) {
      await mkdir(dirname(join(out, file)), { recursive: true });
      await cp(join(root, file), join(out, file));
    }
    const staged = await runtimeImportGraph(out, [service]);
    assert.deepEqual(staged, source);
    assert.deepEqual(staged.packages, []);
    await assert.rejects(access(join(out, ".claude")));
    const { createIllustrationBuildServices } = await import(
      pathToFileURL(join(out, service)).href
    );
    const s = createIllustrationBuildServices({ authorize: async () => {} });
    try {
      const result = await s.preview({
        actor: { id: "packaged-user", tenantId: "tenant" },
        input: {
          schemaVersion: "atlas-illustration-build/1",
          toolkitVersion: "1.0.0",
          themeProfile: "atlas-legacy/1",
          title: "Packaged processor",
          source: "hosted-builder",
          parts: [
            { id: "cpu", recipe: "processor", version: 1, at: [0, 0, 0] },
          ],
        },
      });
      assert.equal(result.ok, true);
      assert.ok(result.svg.includes('data-part="cpu"'));
      assert.deepEqual(result.preview, { delivery: "inline", retained: false });
    } finally {
      s.dispose();
    }
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
