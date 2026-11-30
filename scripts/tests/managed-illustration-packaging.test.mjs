import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, cp, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ILLUSTRATION_RUNTIME_ENTRIES,
  runtimeImportGraph,
  stageIllustrationRuntime,
  stageSharedSpecRuntime,
} from "../build-managed.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
test("staged illustration service starts its self-URL worker using only packaged native toolkit", async () => {
  const out = await mkdtemp(join(tmpdir(), "atlas-illustration-runtime-"));
  try {
    const toolkit = await stageIllustrationRuntime({ from: root, outDir: out });
    assert.ok(toolkit.includes("src/illustration/authoring/index.mjs"));
    assert.ok(toolkit.includes("src/illustration/kit/scene.mjs"));
    // DG-472: the figure model build ships with the toolkit; its model files do not.
    assert.deepEqual(ILLUSTRATION_RUNTIME_ENTRIES, [
      "src/illustration/authoring/index.mjs",
      "src/illustration/figure/build.mjs",
    ]);
    for (const file of [
      "src/illustration/figure/build.mjs",
      "src/illustration/figure/frames.mjs",
      "src/illustration/figure/derive.mjs",
      "src/illustration/figure/model.mjs",
      "src/illustration/figure/still-name.mjs",
      "src/illustration/figure/drawing-size.mjs",
    ])
      assert.ok(toolkit.includes(file), file);
    assert.ok(!toolkit.some((p) => !p.endsWith(".mjs")));
    assert.ok(!toolkit.some((p) => /samples|fixtures|test/.test(p)));
    const service = "server/managed/illustration-build-services.mjs";
    const source = await runtimeImportGraph(root, [service]);
    for (const file of source.files.filter((f) => !f.startsWith("src/"))) {
      await mkdir(dirname(join(out, file)), { recursive: true });
      await cp(join(root, file), join(out, file));
    }
    // DG-358: the backup-colour helper and its theme modules come from the shared spec runtime.
    const shared = await stageSharedSpecRuntime({
      from: root,
      outDir: out,
      modules: [service],
    });
    assert.ok(shared.includes("src/themes/drawing-palette.mjs"));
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
      // DG-472: the packaged worker builds a figure model's still and frames.
      const figure = await s.preview({
        actor: { id: "packaged-user", tenantId: "tenant" },
        title: "Packaged block",
        figure: {
          model: "atlas-figure/1",
          intro: "stack",
          hero: "top",
          parts: [
            {
              id: "base",
              solids: [{ rrect: [-20, -20, 20, 20], r: 2, span: [0, 10] }],
            },
            {
              id: "top",
              mounts: { on: "base", from: "up" },
              solids: [{ rrect: [-10, -10, 10, 10], r: 2, span: [10, 20] }],
            },
          ],
        },
      });
      assert.equal(figure.ok, true, JSON.stringify(figure.diagnostics));
      assert.ok(figure.svg.includes('data-part="top"'));
      assert.deepEqual(Object.keys(figure.frames), [
        "assembly-25",
        "assembly-50",
        "assembly-75",
      ]);
      assert.deepEqual(figure.preview, { delivery: "inline", retained: false });
    } finally {
      s.dispose();
    }
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
